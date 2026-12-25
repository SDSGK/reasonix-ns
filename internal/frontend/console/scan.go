package console

// Local discovery ported from project-console/lib/scan.js; only wire/config types are used.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"reasonix/internal/contract/config"
)

const (
	scanMaxDepth       = 3
	scanMaxDirs        = 4000
	scanSegmentMax     = 48
	scanFallbackFolder = "custom"
)

var (
	scanSkipDirs = map[string]bool{
		"node_modules": true, "target": true, ".git": true, ".svn": true,
		".hg": true, "build": true, "dist": true, "out": true, "bin": true,
		"obj": true, ".idea": true, ".vscode": true, ".gradle": true,
		".next": true, ".nuxt": true, ".output": true, ".turbo": true,
		".parcel-cache": true, ".pnpm-store": true, "coverage": true,
		"vendor": true, "runtime": true, "logs": true, ".venv": true,
		"venv": true, "__pycache__": true,
	}
	scanViteConfigs       = []string{"vite.config.js", "vite.config.ts", "vite.config.mjs", "vite.config.mts", "vite.config.cjs"}
	scanWebRootNames      = []string{"WebRoot", "WebContent", "webapp", "web"}
	scanFrameworkKeywords = map[ProjectType]string{TypeElectron: "electron", TypeUniApp: "uni", TypeClient: "tauri"}
	scanPackagingRE       = regexp.MustCompile(`(?s)<packaging>\s*([^<\s]+)\s*</packaging>`)
	scanModuleRE          = regexp.MustCompile(`(?s)<module>\s*([^<\s]+)\s*</module>`)
	scanPropsPortRE       = regexp.MustCompile(`(?m)^[ \t]*server\.port[ \t]*=[ \t]*([0-9]+)`)
	scanPropsCtxRE        = regexp.MustCompile(`(?m)^[ \t]*server\.(?:servlet\.)?context-path[ \t]*=[ \t]*(\S*)`)
	scanPropsProfRE       = regexp.MustCompile(`(?m)^[ \t]*spring\.profiles\.active[ \t]*=[ \t]*(\S+)`)
	scanVitePortRE        = regexp.MustCompile(`(?s)server\s*:\s*\{[\s\S]{0,600}?port\s*:\s*([0-9]{1,5})`)
	scanYAMLServerRE      = regexp.MustCompile(`^server:\s*$`)
	scanYAMLPortRE        = regexp.MustCompile(`^\s+port:\s*([0-9]+)`)
	scanYAMLContextRE     = regexp.MustCompile(`^\s+context-path:\s*(\S+)`)
)

// scanPomInfo is the subset of a pom.xml needed to classify a Maven project.
type scanPomInfo struct {
	packaging string
	boot      bool
}

// scanDetectResult bundles one directory probe for DetectProjectType and ScanProjects.
type scanDetectResult struct {
	typ    ProjectType
	flavor ProjectType
	mode   ProjectMode
	app    AppInfo
	web    *WebInfo
	legacy *LegacyInfo
}

// DetectProjectType reports type and default mode; empty mode means not runnable.
func DetectProjectType(dir string) (ProjectType, ProjectMode) {
	result := scanDetect(dir)
	return result.typ, result.mode
}

// ScanProjects walks enabled folders, merges overrides/usage and returns views plus warnings.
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
	scanSanitizeDepends(result)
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

// scanExtra includes settings.ExtraProjects under a synthetic "custom" folder.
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

// scanWalk does a bounded DFS stopping at each project root, like scan.js walkFolder().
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

// scanAddMavenModules collects a pom aggregator plus its direct submodules.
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

// scanSlugSegment folds non-ASCII/punctuation into '-' and appends a short FNV-1a hash.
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
	p.Port = scanEffectivePort(p, cfg)
	p.ContextPath = scanFirstNonEmpty(cfg.ContextPath, p.App.ContextPath)
	jdk, jdkHome := scanResolveJDK(*p, cfg.JDK, settings, defaults)
	p.JDK = jdk
	p.JDKHome = jdkHome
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
	p.DependsOn = scanCleanDependsOn(p.ID, cfg.DependsOn)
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

// scanCleanDependsOn copies cfg.DependsOn without blanks, self-refs or duplicates.
func scanCleanDependsOn(id string, raw []string) []string {
	out := make([]string, 0, len(raw))
	seen := map[string]bool{}
	for _, dep := range raw {
		dep = strings.TrimSpace(dep)
		if dep != "" && dep != id && !seen[dep] {
			seen[dep] = true
			out = append(out, dep)
		}
	}
	return out
}

// scanSanitizeDepends drops unknown ids and mutual cycles; longer cycles are cut by the galaxy.
func scanSanitizeDepends(projects []Project) {
	known := map[string]bool{}
	deps := map[string][]string{}
	for _, p := range projects {
		known[p.ID] = true
		deps[p.ID] = p.DependsOn
	}
	for i := range projects {
		id := projects[i].ID
		clean := make([]string, 0, len(deps[id]))
		for _, dep := range deps[id] {
			if known[dep] && dep != id && (!slices.Contains(deps[dep], id) || id > dep) {
				clean = append(clean, dep)
			}
		}
		projects[i].DependsOn = clean
	}
}
func scanDefaultMode(typ ProjectType) ProjectMode {
	switch typ {
	case TypeTomcat:
		return ModeTomcat
	case TypeBoot:
		return ModeBoot
	case TypeWeb, TypeElectron, TypeUniApp, TypeClient:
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
	port, ok := 0, false
	switch p.Type {
	case TypeWeb:
		if p.Web != nil && p.Web.Port != nil {
			port, ok = *p.Web.Port, true
		}
	case TypeWebRoot:
		port, ok = 8080, true
	default:
		if p.App.Port != nil {
			port, ok = *p.App.Port, true
		}
	}
	if !ok || port <= 0 {
		return nil
	}
	return &port
}

// scanProjectsConfigPath locates saved port overrides.
var scanProjectsConfigPath = func() string {
	return filepath.Join(config.MemoryUserDir(), "console", projectsFileName)
}

// scanEffectivePort honours cfg.Port unless the declaring file was edited later.
func scanEffectivePort(p *Project, cfg ProjectConfig) *int {
	declared := scanDeclaredPort(p)
	if cfg.Port == nil {
		return declared
	}
	if declared == nil || *declared == *cfg.Port || !scanPortConfigEdited(p) {
		return cfg.Port
	}
	return declared
}
func scanPortConfigEdited(p *Project) bool {
	override, err := os.Stat(scanProjectsConfigPath())
	if err != nil {
		return false
	}
	files, base := []string{"application.properties", "application.yml", "application.yaml"}, filepath.Join(p.Dir, "src", "main", "resources")
	if p.Type == TypeWeb {
		files, base = scanViteConfigs, p.Dir
	}
	for _, name := range files {
		if st, err := os.Stat(filepath.Join(base, name)); err == nil && st.ModTime().After(override.ModTime()) {
			return true
		}
	}
	return false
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
	case TypeTomcat, TypeBoot, TypeWeb, TypeWebRoot, TypeElectron, TypeUniApp, TypeClient:
		return true
	default:
		return false
	}
}
func scanDetect(dir string) scanDetectResult {
	result := scanDetectResult{typ: TypeUnknown}
	if scanIsFile(filepath.Join(dir, "pom.xml")) {
		pom := scanParsePom(scanReadText(filepath.Join(dir, "pom.xml")))
		result.typ, result.mode = scanClassifyPom(pom)
		result.flavor, result.app = TypeBackend, scanParseAppConfig(dir) // Maven is a back end
		return result
	}
	if legacy := scanParseLegacy(dir); legacy != nil {
		result.typ, result.mode, result.flavor = TypeWebRoot, ModeWebRoot, TypeFrontend
		result.legacy, result.app = legacy, scanParseAppConfig(dir)
		return result
	}
	flavor := scanPackageFlavor(dir)
	web := scanParseWebConfig(dir)
	if web == nil {
		web = scanParseNodeScript(dir)
	}
	if web != nil {
		typ := TypeWeb
		if keyword := scanFrameworkKeywords[flavor]; keyword != "" {
			typ = flavor
			web.DevScript = scanFrameworkDevScript(dir, keyword, web.DevScript)
			if web.Port != nil {
				result.app.Port = web.Port
			} // keep Vite's declared port
		}
		result.typ, result.mode, result.web, result.flavor = typ, ModeWeb, web, flavor
		return result
	}
	if scanIsFile(filepath.Join(dir, "go.mod")) {
		result.flavor = TypeBackend
	}
	result.app = scanParseAppConfig(dir)
	return result
}

// scanPackageFlavor reads package.json to classify front/client/back/uni-app/Electron/Tauri.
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
	case has("@tauri-apps/api", "@tauri-apps/cli", "@tauri-apps/tauri"):
		return TypeClient
	case has("express", "nestjs", "@nestjs/core", "koa", "fastify", "egg", "egg-core"):
		return TypeBackend
	default:
		return TypeFrontend
	}
}

// scanFrameworkDevScript picks the framework's own dev script over Vite's dev.
func scanFrameworkDevScript(dir, keyword, fallback string) string {
	var pkg map[string]any
	_ = json.Unmarshal([]byte(scanReadText(filepath.Join(dir, "package.json"))), &pkg)
	scripts, _ := pkg["scripts"].(map[string]any)
	for _, name := range []string{"electron:dev", "dev:electron", "dev:h5", "dev:app", "tauri:dev", "dev:tauri", "dev", "start"} {
		cmd, _ := scripts[name].(string)
		if strings.Contains(strings.ToLower(cmd), keyword) {
			return name
		}
	}
	return fallback
}

// scanParseNodeScript recognises Node projects by package.json dev script alone.
func scanParseNodeScript(dir string) *WebInfo {
	pkgPath := filepath.Join(dir, "package.json")
	if !scanIsFile(pkgPath) {
		return nil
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
		inServer, serverIndent := false, -1
		for line := range strings.SplitSeq(scanReadText(file), "\n") {
			line = strings.TrimSuffix(line, "\r")
			trimmed := strings.TrimSpace(line)
			if trimmed == "" || strings.HasPrefix(trimmed, "#") {
				continue
			}
			indent := len(line) - len(strings.TrimLeft(line, " \t"))
			if scanYAMLServerRE.MatchString(trimmed) {
				inServer, serverIndent = true, indent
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
					app.Port = &port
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
	// Collect every dev-server script so a specific environment can be started.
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
