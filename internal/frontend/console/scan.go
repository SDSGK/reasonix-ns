package console

// Local project discovery, ported from project-console/lib/scan.js and the
// merge rules in lib/manager.js. Only wire types from wire.go and config types
// from store.go are used so this file can be compiled independently.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

const (
	scanMaxDepth       = 3
	scanMaxDirs        = 4000
	scanSegmentMax     = 48
	scanFallbackFolder = "custom"
)

var (
	// Directories that never contain a project root worth scanning.
	scanSkipDirs = map[string]bool{
		"node_modules": true, "target": true, ".git": true, ".svn": true,
		".hg": true, "build": true, "dist": true, "out": true, "bin": true,
		"obj": true, ".idea": true, ".vscode": true, ".gradle": true,
		".next": true, ".nuxt": true, ".output": true, ".turbo": true,
		".parcel-cache": true, ".pnpm-store": true, "coverage": true,
		"vendor": true, "runtime": true, "logs": true, ".venv": true,
		"venv": true, "__pycache__": true,
	}
	scanViteConfigs  = []string{"vite.config.js", "vite.config.ts", "vite.config.mjs", "vite.config.mts", "vite.config.cjs"}
	scanWebRootNames = []string{"WebRoot", "WebContent", "webapp", "web"}

	scanPackagingRE   = regexp.MustCompile(`(?s)<packaging>\s*([^<\s]+)\s*</packaging>`)
	scanModuleRE      = regexp.MustCompile(`(?s)<module>\s*([^<\s]+)\s*</module>`)
	scanPropsPortRE   = regexp.MustCompile(`(?m)^[ \t]*server\.port[ \t]*=[ \t]*([0-9]+)`)
	scanPropsCtxRE    = regexp.MustCompile(`(?m)^[ \t]*server\.(?:servlet\.)?context-path[ \t]*=[ \t]*(\S*)`)
	scanPropsProfRE   = regexp.MustCompile(`(?m)^[ \t]*spring\.profiles\.active[ \t]*=[ \t]*(\S+)`)
	scanVitePortRE    = regexp.MustCompile(`(?s)server\s*:\s*\{[\s\S]{0,600}?port\s*:\s*([0-9]{1,5})`)
	scanYAMLServerRE  = regexp.MustCompile(`^server:\s*$`)
	scanYAMLPortRE    = regexp.MustCompile(`^\s+port:\s*([0-9]+)`)
	scanYAMLContextRE = regexp.MustCompile(`^\s+context-path:\s*(\S+)`)
)

// scanPomInfo is the subset of a pom.xml needed to classify a Maven project.
type scanPomInfo struct {
	packaging string
	boot      bool
}

// scanDetectResult bundles everything one directory probe discovers, so
// DetectProjectType and ScanProjects share a single filesystem walk.
type scanDetectResult struct {
	typ    ProjectType
	flavor ProjectType
	mode   ProjectMode
	app    AppInfo
	web    *WebInfo
	legacy *LegacyInfo
}

// DetectProjectType reports the project type and its default launch mode.
// An empty mode means the directory is not runnable (lib/aggregate/unknown).
func DetectProjectType(dir string) (ProjectType, ProjectMode) {
	result := scanDetect(dir)
	return result.typ, result.mode
}

// ScanProjects walks every enabled settings.Folders root, merges per-project
// overrides and usage counters, and returns runnable views plus scan warnings.
func ScanProjects(settings Settings, cfgs ProjectConfigs, usage map[string]Usage, workspaceRoots []string) ([]Project, []string) {
	projects := make([]Project, 0)
	warnings := make([]string, 0)
	usedIDs := map[string]bool{}
	seenDirs := map[string]bool{}
	defaults := DefaultSettings()

	scanFolders(&settings, &projects, &warnings, usedIDs, seenDirs)
	scanExtra(&settings, &projects, &warnings, usedIDs, seenDirs)

	result := make([]Project, 0, len(projects))
	for _, project := range projects {
		cfg := cfgs[project.ID]
		if cfg.Hidden {
			continue
		}
		scanApplyOverrides(&project, cfg, settings, defaults, workspaceRoots)
		scanApplyUsage(&project, usage[project.ID])
		result = append(result, project)
	}
	return result, warnings
}

func scanFolders(settings *Settings, projects *[]Project, warnings *[]string, usedIDs, seenDirs map[string]bool) {
	for _, folder := range settings.Folders {
		if !folder.Enabled {
			continue
		}
		raw := strings.TrimSpace(folder.Path)
		if raw == "" {
			continue
		}
		root, err := filepath.Abs(raw)
		if err != nil || !scanIsDir(root) {
			*warnings = append(*warnings, "扫描根目录不存在或不可读："+raw)
			continue
		}
		anchor := root
		if codeDir := filepath.Join(root, "code"); scanIsDir(codeDir) {
			anchor = codeDir
		}
		skipped, truncated := scanWalk(folder, anchor, projects, usedIDs, seenDirs)
		for _, dir := range skipped {
			*warnings = append(*warnings, "无法读取目录："+dir)
		}
		if truncated {
			*warnings = append(*warnings, fmt.Sprintf("扫描达到目录上限 %d，结果可能不完整：%s", scanMaxDirs, root))
		}
	}
}

// scanExtra includes settings.ExtraProjects the same way upstream's
// scanExtra() does: under a synthetic "custom" folder rooted at the parent.
func scanExtra(settings *Settings, projects *[]Project, warnings *[]string, usedIDs, seenDirs map[string]bool) {
	for _, raw := range settings.ExtraProjects {
		dir := strings.TrimSpace(raw)
		if dir == "" || !filepath.IsAbs(dir) {
			continue
		}
		dir = filepath.Clean(dir)
		if seenDirs[dir] || !scanIsDir(dir) {
			continue
		}
		detected := scanDetect(dir)
		if !scanRunnable(detected.typ) {
			continue
		}
		folder := Folder{ID: scanFallbackFolder, Name: scanFallbackFolder, Path: filepath.Dir(dir), Enabled: true}
		if scanAddMavenModules(folder, folder.Path, dir, projects, usedIDs, seenDirs) {
			continue
		}
		scanAddProject(folder, folder.Path, dir, projects, usedIDs, seenDirs)
	}
}

// scanWalk performs a bounded depth-first walk and stops descending as soon as
// a project root is recognised, mirroring scan.js's walkFolder().
func scanWalk(folder Folder, anchor string, projects *[]Project, usedIDs, seenDirs map[string]bool) ([]string, bool) {
	type scanFrame struct {
		dir   string
		depth int
	}
	stack := []scanFrame{{dir: anchor, depth: 0}}
	skipped := make([]string, 0)
	visited := 0
	for len(stack) > 0 && visited < scanMaxDirs {
		current := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		visited++

		if scanIsFile(filepath.Join(current.dir, "pom.xml")) {
			if scanAddMavenModules(folder, anchor, current.dir, projects, usedIDs, seenDirs) {
				continue
			}
			scanAddProject(folder, anchor, current.dir, projects, usedIDs, seenDirs)
			continue
		}
		detected := scanDetect(current.dir)
		if scanRunnable(detected.typ) {
			scanAddProject(folder, anchor, current.dir, projects, usedIDs, seenDirs)
			continue
		}
		if current.depth >= scanMaxDepth {
			continue
		}
		entries, err := os.ReadDir(current.dir)
		if err != nil {
			skipped = append(skipped, current.dir)
			continue
		}
		// os.ReadDir returns entries sorted by name; reverse-pushing keeps the
		// traversal in stable lexicographic order.
		for _, v := range slices.Backward(entries) {
			name := v.Name()
			if strings.HasPrefix(name, ".") || scanSkipDirs[name] {
				continue
			}
			if !v.IsDir() {
				continue
			}
			stack = append(stack, scanFrame{dir: filepath.Join(current.dir, name), depth: current.depth + 1})
		}
	}
	return skipped, len(stack) > 0
}

// scanAddMavenModules collects a packaging=pom aggregator plus the direct
// submodules that declare their own pom, exactly like addMavenProject().
func scanAddMavenModules(folder Folder, anchor, dir string, projects *[]Project, usedIDs, seenDirs map[string]bool) bool {
	body := scanReadText(filepath.Join(dir, "pom.xml"))
	if body == "" {
		return false
	}
	pom := scanParsePom(body)
	if pom.packaging != "pom" {
		return false
	}
	scanAddProject(folder, anchor, dir, projects, usedIDs, seenDirs)
	// Preserve declaration order of <module> entries.
	for _, module := range scanModuleRE.FindAllStringSubmatch(scanStripXMLComments(body), -1) {
		modDir := filepath.Join(dir, filepath.FromSlash(module[1]))
		if !scanIsFile(filepath.Join(modDir, "pom.xml")) {
			continue
		}
		scanAddProject(folder, anchor, modDir, projects, usedIDs, seenDirs)
	}
	return true
}

func scanAddProject(folder Folder, anchor, dir string, projects *[]Project, usedIDs, seenDirs map[string]bool) {
	cleanDir := filepath.Clean(dir)
	if seenDirs[cleanDir] {
		return
	}
	rel := "."
	if r, err := filepath.Rel(anchor, cleanDir); err == nil {
		rel = filepath.ToSlash(r)
	}
	if rel == "" {
		rel = "."
	}
	id := scanProjectID(folder.ID, rel)
	if err := ValidateProjectID(id); err != nil {
		return
	}
	id = scanUniqueID(id, usedIDs)
	usedIDs[id] = true
	seenDirs[cleanDir] = true

	detected := scanDetect(cleanDir)
	project := Project{
		ID:         id,
		Source:     SourceConsole,
		Group:      scanGroup(folder),
		FolderID:   folder.ID,
		FolderPath: folder.Path,
		Rel:        scanRelValue(rel),
		Name:       filepath.Base(cleanDir),
		Dir:        cleanDir,
		Type:       detected.typ,
		Flavor:     detected.flavor,
		Runnable:   scanRunnable(detected.typ),
		App:        detected.app,
		Web:        detected.web,
		Legacy:     detected.legacy,
		Status:     Status{State: StateStopped},
	}
	*projects = append(*projects, project)
}

func scanGroup(folder Folder) string {
	if folder.Name != "" {
		return folder.Name
	}
	return folder.ID
}

func scanRelValue(rel string) string {
	if rel == "." {
		return ""
	}
	return rel
}

func scanProjectID(folderID, rel string) string {
	if rel == "." || rel == "" {
		return folderID
	}
	parts := strings.Split(rel, "/")
	for i, part := range parts {
		parts[i] = scanSlugSegment(part)
	}
	return folderID + "/" + strings.Join(parts, "/")
}

// scanSlugSegment folds non-ASCII and punctuation into '-' and appends a short
// FNV-1a hash (like upstream's slug.js) to avoid collisions between names that
// look the same after folding.
func scanSlugSegment(value string) string {
	raw := strings.TrimSpace(value)
	var b strings.Builder
	lastDash := false
	for _, r := range raw {
		ascii := (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') ||
			(r >= '0' && r <= '9') || r == '_' || r == '.' || r == '-'
		if ascii {
			b.WriteRune(r)
			lastDash = false
			continue
		}
		if !lastDash {
			b.WriteByte('-')
			lastDash = true
		}
	}
	segment := strings.Trim(b.String(), "-.")
	if len(segment) > scanSegmentMax {
		segment = strings.TrimRight(segment[:scanSegmentMax], "-.")
	}
	if segment == "" {
		return "dir-" + scanShortHash(raw)
	}
	if !scanIsASCII(raw) {
		return segment + "-" + scanShortHash(raw)
	}
	return segment
}

func scanShortHash(text string) string {
	var h uint32 = 2166136261
	for i := range len(text) {
		h ^= uint32(text[i])
		h *= 16777619
	}
	encoded := strconv.FormatUint(uint64(h), 36)
	if len(encoded) < 4 {
		encoded += "0000"[:4-len(encoded)]
	}
	return encoded[:4]
}

func scanIsASCII(s string) bool {
	for i := range len(s) {
		if s[i] > 127 {
			return false
		}
	}
	return true
}

func scanUniqueID(base string, used map[string]bool) string {
	if !used[base] {
		return base
	}
	for n := 2; ; n++ {
		candidate := base + "-" + strconv.Itoa(n)
		if !used[candidate] {
			return candidate
		}
	}
}

func scanApplyOverrides(p *Project, cfg ProjectConfig, settings, defaults Settings, workspaceRoots []string) {
	p.Enabled = cfg.Enabled
	if cfg.Mode != "" {
		p.Mode = ProjectMode(cfg.Mode)
	} else if p.Runnable {
		p.Mode = scanDefaultMode(p.Type)
	}
	if cfg.Port != nil {
		port := *cfg.Port
		p.Port = &port
	} else {
		p.Port = scanDeclaredPort(p)
	}
	if cfg.ContextPath != "" {
		p.ContextPath = cfg.ContextPath
	} else {
		p.ContextPath = p.App.ContextPath
	}
	jdk := cfg.JDK
	if jdk == "" {
		jdk = settings.DefaultJDK
	}
	if jdk == "" {
		jdk = defaults.DefaultJDK
	}
	p.JDK = jdk
	p.JDKHome = settings.JDKs[jdk]
	if p.JDKHome == "" {
		p.JDKHome = defaults.JDKs[jdk]
	}

	p.Xmx = scanFirstNonEmpty(cfg.Xmx, settings.DefaultXmx, defaults.DefaultXmx)
	p.Xms = scanFirstNonEmpty(cfg.Xms, settings.DefaultXms, defaults.DefaultXms)
	p.VMArgs = scanFirstNonEmpty(cfg.VMArgs, settings.DefaultVMArgs, defaults.DefaultVMArgs)
	p.ProgramArgs = cfg.ProgramArgs
	p.BuildArgs = scanFirstNonEmpty(cfg.BuildArgs, settings.DefaultBuildArgs, defaults.DefaultBuildArgs)
	p.BuildScript = cfg.BuildScript
	if p.BuildScript == "" && p.Web != nil {
		p.BuildScript = p.Web.BuildScript
	}
	p.Notes = cfg.Notes
	p.PreLaunchCommand = cfg.PreLaunchCommand

	if cfg.WorkspaceRoot != "" {
		p.WorkspaceRoot = cfg.WorkspaceRoot
	} else {
		p.WorkspaceRoot = scanClosestWorkspaceRoot(p.Dir, workspaceRoots)
	}
	if p.Port != nil && *p.Port > 0 {
		path := p.ContextPath
		if path == "" || path == "/" {
			path = ""
		}
		p.URL = "http://127.0.0.1:" + strconv.Itoa(*p.Port) + path
	}
}

func scanFirstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

func scanDefaultMode(typ ProjectType) ProjectMode {
	switch typ {
	case TypeTomcat:
		return ModeTomcat
	case TypeBoot:
		return ModeBoot
	case TypeWeb:
		return ModeWeb
	case TypeWebRoot:
		return ModeWebRoot
	default:
		return ""
	}
}

// scanDeclaredPort follows manager.js: Vite config for web projects, the
// default Tomcat port for webroot, application config for Java projects.
func scanDeclaredPort(p *Project) *int {
	var port int
	switch p.Type {
	case TypeWeb:
		if p.Web == nil || p.Web.Port == nil {
			return nil
		}
		port = *p.Web.Port
	case TypeWebRoot:
		port = 8080
	default:
		if p.App.Port == nil {
			return nil
		}
		port = *p.App.Port
	}
	if port <= 0 {
		return nil
	}
	value := port
	return &value
}

func scanApplyUsage(p *Project, u Usage) {
	p.Usage.Count = u.Count
	p.Usage.Score = u.Score
	if u.LastAt != nil {
		p.Usage.LastAt = *u.LastAt
	}
}

func scanClosestWorkspaceRoot(dir string, workspaceRoots []string) string {
	best := ""
	for _, raw := range workspaceRoots {
		root := strings.TrimSpace(raw)
		if root == "" || !filepath.IsAbs(root) {
			continue
		}
		root = filepath.Clean(root)
		if !scanIsDir(root) || !scanWithin(dir, root) {
			continue
		}
		if len(root) > len(best) {
			best = root
		}
	}
	return best
}

func scanWithin(dir, root string) bool {
	rel, err := filepath.Rel(root, dir)
	if err != nil {
		return false
	}
	if rel == "." {
		return true
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func scanRunnable(typ ProjectType) bool {
	switch typ {
	case TypeTomcat, TypeBoot, TypeWeb, TypeWebRoot:
		return true
	default:
		return false
	}
}

func scanDetect(dir string) scanDetectResult {
	result := scanDetectResult{typ: TypeUnknown}
	pomPath := filepath.Join(dir, "pom.xml")
	if scanIsFile(pomPath) {
		pom := scanParsePom(scanReadText(pomPath))
		result.typ, result.mode = scanClassifyPom(pom)
		result.flavor = TypeBackend // a Maven build is a back end
		result.app = scanParseAppConfig(dir)
		return result
	}
	// No pom: prefer the traditional WebRoot layout, then Vite.
	if legacy := scanParseLegacy(dir); legacy != nil {
		result.typ = TypeWebRoot
		result.mode = ModeWebRoot
		result.flavor = TypeFrontend
		result.legacy = legacy
		result.app = scanParseAppConfig(dir)
		return result
	}
	if web := scanParseWebConfig(dir); web != nil {
		result.typ = TypeWeb
		result.mode = ModeWeb
		result.web = web
		result.flavor = scanPackageFlavor(dir)
		return result
	}
	// A Node project without a Vite config can still be a runnable client:
	// Electron and uni-app often ship their own dev script, not vite.config.
	if web := scanParseNodeScript(dir); web != nil {
		result.typ = TypeWeb
		result.mode = ModeWeb
		result.web = web
		result.flavor = scanPackageFlavor(dir)
		return result
	}
	// A Go service (go.mod) is a back end even though this console launches
	// Java/Vite projects; it is a workspace star, not a console-launched one.
	if scanIsFile(filepath.Join(dir, "go.mod")) {
		result.flavor = TypeBackend
	}
	result.app = scanParseAppConfig(dir)
	return result
}

// scanPackageFlavor reads package.json dependencies to tell a front end, a
// client and a back end apart, and recognises uni-app and Electron. It never
// changes the launch mode — it only names the star in the galaxy.
func scanPackageFlavor(dir string) ProjectType {
	pkgPath := filepath.Join(dir, "package.json")
	if !scanIsFile(pkgPath) {
		return TypeFrontend
	}
	structured := struct {
		Dependencies    map[string]string `json:"dependencies"`
		DevDependencies map[string]string `json:"devDependencies"`
	}{}
	if err := json.Unmarshal([]byte(scanReadText(pkgPath)), &structured); err != nil {
		return TypeFrontend
	}
	has := func(names ...string) bool {
		for _, n := range names {
			if _, ok := structured.Dependencies[n]; ok {
				return true
			}
			if _, ok := structured.DevDependencies[n]; ok {
				return true
			}
		}
		return false
	}
	switch {
	case has("@dcloudio/uni-app", "@dcloudio/vite-plugin-uni", "@dcloudio/uni-cli-shared"):
		return TypeUniApp
	case has("electron", "electron-builder", "@electron/rebuild"):
		return TypeElectron
	case has("express", "nestjs", "@nestjs/core", "koa", "fastify", "egg", "egg-core"):
		return TypeBackend
	default:
		return TypeFrontend
	}
}

// scanParseNodeScript recognises a runnable Node project by its package.json
// dev script alone, for frameworks (Electron, uni-app CLI) that do not ship a
// vite.config. It mirrors scanParseWebConfig's script selection.
func scanParseNodeScript(dir string) *WebInfo {
	pkgPath := filepath.Join(dir, "package.json")
	if !scanIsFile(pkgPath) {
		return nil
	}
	// If a Vite config exists scanParseWebConfig already handled this dir.
	if web := scanParseWebConfig(dir); web != nil {
		return web
	}
	var pkg struct {
		Name    string            `json:"name"`
		Scripts map[string]string `json:"scripts"`
	}
	if err := json.Unmarshal([]byte(scanReadText(pkgPath)), &pkg); err != nil {
		return nil
	}
	dev := ""
	for _, name := range []string{"dev", "start", "electron:dev", "dev:h5"} {
		if pkg.Scripts[name] != "" {
			dev = name
			break
		}
	}
	if dev == "" {
		return nil
	}
	name := pkg.Name
	if name == "" {
		name = filepath.Base(dir)
	}
	return &WebInfo{Name: name, DevScript: dev, BuildScript: "build", PackageManager: scanDetectPackageManager(dir)}
}

func scanParsePom(body string) scanPomInfo {
	text := scanStripXMLComments(body)
	info := scanPomInfo{packaging: "jar"}
	if match := scanPackagingRE.FindStringSubmatch(text); len(match) == 2 {
		info.packaging = strings.ToLower(strings.TrimSpace(match[1]))
	}
	info.boot = strings.Contains(text, "spring-boot-maven-plugin") ||
		strings.Contains(text, "spring-boot-starter-parent") ||
		strings.Contains(text, "spring-boot-dependencies")
	return info
}

func scanStripXMLComments(body string) string {
	for {
		start := strings.Index(body, "<!--")
		if start < 0 {
			return body
		}
		end := strings.Index(body[start+4:], "-->")
		if end < 0 {
			return body[:start]
		}
		body = body[:start] + body[start+4+end+3:]
	}
}

func scanClassifyPom(pom scanPomInfo) (ProjectType, ProjectMode) {
	switch pom.packaging {
	case "war":
		return TypeTomcat, ModeTomcat
	case "jar":
		if pom.boot {
			return TypeBoot, ModeBoot
		}
		return TypeLib, ""
	case "pom":
		return TypeAggregate, ""
	default:
		return TypeUnknown, ""
	}
}

func scanParseAppConfig(dir string) AppInfo {
	app := AppInfo{}
	resources := filepath.Join(dir, "src", "main", "resources")
	propsPath := filepath.Join(resources, "application.properties")
	if scanIsFile(propsPath) {
		text := scanReadText(propsPath)
		if match := scanPropsPortRE.FindStringSubmatch(text); len(match) == 2 {
			if port, err := strconv.Atoi(match[1]); err == nil && port > 0 && port <= 65535 {
				value := port
				app.Port = &value
				app.Source = "application.properties"
			}
		}
		if match := scanPropsCtxRE.FindStringSubmatch(text); len(match) == 2 && app.ContextPath == "" {
			app.ContextPath = scanCleanYAMLValue(match[1])
		}
		if match := scanPropsProfRE.FindStringSubmatch(text); len(match) == 2 {
			app.Profile = strings.TrimSpace(match[1])
		}
	}
	for _, name := range []string{"application.yml", "application.yaml"} {
		file := filepath.Join(resources, name)
		if !scanIsFile(file) {
			continue
		}
		inServer := false
		serverIndent := -1
		for line := range strings.SplitSeq(scanReadText(file), "\n") {
			line = strings.TrimSuffix(line, "\r")
			trimmed := strings.TrimSpace(line)
			if trimmed == "" || strings.HasPrefix(trimmed, "#") {
				continue
			}
			indent := len(line) - len(strings.TrimLeft(line, " \t"))
			if scanYAMLServerRE.MatchString(trimmed) {
				inServer = true
				serverIndent = indent
				continue
			}
			if !inServer {
				continue
			}
			if indent <= serverIndent {
				inServer = false
				continue
			}
			if match := scanYAMLPortRE.FindStringSubmatch(line); len(match) == 2 && app.Port == nil {
				if port, err := strconv.Atoi(match[1]); err == nil && port > 0 && port <= 65535 {
					value := port
					app.Port = &value
					app.Source = name
				}
			}
			if match := scanYAMLContextRE.FindStringSubmatch(line); len(match) == 2 && app.ContextPath == "" {
				app.ContextPath = scanCleanYAMLValue(match[1])
			}
		}
		if app.Port != nil {
			break
		}
	}
	return app
}

func scanCleanYAMLValue(value string) string {
	return strings.Trim(strings.TrimSpace(value), "\"'")
}

func scanParseWebConfig(dir string) *WebInfo {
	pkgPath := filepath.Join(dir, "package.json")
	if !scanIsFile(pkgPath) {
		return nil
	}
	configFile := ""
	for _, name := range scanViteConfigs {
		candidate := filepath.Join(dir, name)
		if scanIsFile(candidate) {
			configFile = candidate
			break
		}
	}
	if configFile == "" {
		return nil
	}
	var pkg struct {
		Name    string            `json:"name"`
		Scripts map[string]string `json:"scripts"`
	}
	if err := json.Unmarshal([]byte(scanReadText(pkgPath)), &pkg); err != nil {
		pkg.Scripts = nil
	}
	web := &WebInfo{
		Name:           pkg.Name,
		BuildScript:    "build",
		PackageManager: scanDetectPackageManager(dir),
	}
	if web.Name == "" {
		web.Name = filepath.Base(dir)
	}
	for _, name := range []string{"dev", "start"} {
		if pkg.Scripts[name] != "" {
			web.DevScript = name
			break
		}
	}
	// Collect every script that looks like a dev server so the model can start
	// a specific environment (dev / test / prod) instead of always the default.
	for name := range pkg.Scripts {
		lower := strings.ToLower(name)
		if lower == "build" || strings.HasPrefix(lower, "build:") || lower == "preview" || lower == "test" {
			continue
		}
		if strings.HasPrefix(lower, "dev") || strings.HasPrefix(lower, "start") || strings.HasPrefix(lower, "serve") {
			web.RunScripts = append(web.RunScripts, name)
		}
	}
	slices.Sort(web.RunScripts)
	if pkg.Scripts["build"] != "" {
		web.BuildScript = "build"
	} else if pkg.Scripts["build:dev"] != "" {
		web.BuildScript = "build:dev"
	} else {
		for name := range pkg.Scripts {
			if strings.HasPrefix(name, "build:") {
				web.BuildScript = name
				break
			}
		}
	}
	if match := scanVitePortRE.FindStringSubmatch(scanReadText(configFile)); len(match) == 2 {
		if port, err := strconv.Atoi(match[1]); err == nil && port > 0 && port <= 65535 {
			value := port
			web.Port = &value
		}
	}
	return web
}

func scanParseLegacy(dir string) *LegacyInfo {
	for _, name := range scanWebRootNames {
		webRoot := filepath.Join(dir, name)
		if !scanIsDir(webRoot) || !scanIsFile(filepath.Join(webRoot, "WEB-INF", "web.xml")) {
			continue
		}
		legacy := &LegacyInfo{WebRoot: webRoot}
		legacy.SourceDir = scanFirstDir(dir, []string{filepath.Join("src", "java"), filepath.Join("src", "main", "java"), "src"})
		legacy.ConfDir = scanFirstDir(dir, []string{filepath.Join("src", "conf"), filepath.Join("src", "main", "resources"), "conf", "resources"})
		libDir := filepath.Join(webRoot, "WEB-INF", "lib")
		if entries, err := os.ReadDir(libDir); err == nil {
			for _, entry := range entries {
				if !entry.IsDir() && strings.HasSuffix(strings.ToLower(entry.Name()), ".jar") {
					legacy.LibCount++
				}
			}
		}
		classesDir := filepath.Join(webRoot, "WEB-INF", "classes")
		if entries, err := os.ReadDir(classesDir); err == nil && len(entries) > 0 {
			legacy.ClassesReady = true
		}
		return legacy
	}
	return nil
}

func scanFirstDir(dir string, names []string) string {
	for _, name := range names {
		candidate := filepath.Join(dir, name)
		if scanIsDir(candidate) {
			return candidate
		}
	}
	return ""
}

func scanIsFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

func scanIsDir(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

func scanReadText(path string) string {
	body, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return string(body)
}
