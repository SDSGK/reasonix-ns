package projectwiki

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

// scanLimits bound what a scan may read. A project is scanned on a user's
// click, so it must answer in milliseconds and never walk a monorepo into
// oblivion: the tree is shallow, the file count is capped, and the directories
// that only ever hold build output are skipped.
const (
	maxTreeDepth    = 2
	maxTreeEntries  = 200
	maxScanFiles    = 4000
	maxDependencies = 80
)

// ignoredDirs are directories that hold generated output or another project's
// checkout; none of them says anything about this project.
var ignoredDirs = map[string]bool{
	".git": true, ".hg": true, ".svn": true, "node_modules": true,
	"dist": true, "build": true, "out": true, "target": true, "vendor": true,
	".next": true, ".nuxt": true, ".venv": true, "venv": true, "__pycache__": true,
	".idea": true, ".vscode": true, ".cache": true, "coverage": true,
	".gradle": true, ".terraform": true, "Pods": true, "DerivedData": true,
}

// languageByExt maps a file extension to the language a project is written in.
var languageByExt = map[string]string{
	".go": "Go", ".ts": "TypeScript", ".tsx": "TypeScript", ".js": "JavaScript",
	".jsx": "JavaScript", ".vue": "Vue", ".svelte": "Svelte", ".py": "Python",
	".rs": "Rust", ".java": "Java", ".kt": "Kotlin", ".kts": "Kotlin",
	".rb": "Ruby", ".php": "PHP", ".cs": "C#", ".c": "C", ".h": "C",
	".cpp": "C++", ".cc": "C++", ".hpp": "C++", ".swift": "Swift",
	".dart": "Dart", ".scala": "Scala", ".sh": "Shell", ".sql": "SQL",
	".ex": "Elixir", ".exs": "Elixir", ".hs": "Haskell", ".lua": "Lua",
	".m": "Objective-C", ".mm": "Objective-C++", ".pl": "Perl", ".r": "R",
}

// entryCandidates are the files a project is usually started from.
var entryCandidates = []string{
	"main.go", "cmd/main.go", "src/main.ts", "src/main.tsx", "src/main.js",
	"src/index.ts", "src/index.tsx", "src/index.js", "src/App.vue", "src/app.ts",
	"src/main.rs", "src/main.rs", "main.rs", "lib/main.dart", "index.html",
	"src/index.html", "main.py", "app.py", "manage.py", "src/app.py",
	"Program.cs", "Program.kt", "main.swift", "index.php", "artisan",
	"server.ts", "server.js", "app.js", "app.ts",
}

// Scan reads a project and reports what it is. It only reads files: no
// manifest is executed, no build is run, nothing in the project can answer
// back.
func Scan(root string) (Facts, error) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return Facts{}, err
	}
	// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
	if info, err := os.Stat(abs); err != nil || !info.IsDir() {
		return Facts{}, os.ErrNotExist
	}
	facts := Facts{
		Schema:      Schema,
		ProjectRoot: abs,
		Generator:   "scan/v1",
	}
	evidence := map[string]bool{}
	collectManifests(abs, &facts, evidence)
	collectTree(abs, &facts)
	collectLanguages(abs, &facts)
	collectEntrypoints(abs, &facts)
	facts.SourceEvidence = sortedKeys(evidence)
	facts.Fingerprint = fingerprint(abs, facts)
	if facts.Summary == "" {
		facts.Summary = fallbackSummary(facts)
	}
	return facts, nil
}

// collectManifests reads every manifest it recognises. Each parser appends to
// the same facts, so a project with a frontend and a service in one tree ends
// up with both stacks. A workspace often holds its projects one level down, so
// when the root answers nothing the directories under it are read too; the root
// is not second-guessed when it has its own manifest.
func collectManifests(root string, facts *Facts, evidence map[string]bool) {
	before := len(evidence)
	collectManifestsAt(root, facts, evidence)
	if len(evidence) > before {
		return
	}
	for _, dir := range scanDirs(root) {
		collectManifestsAt(dir, facts, evidence)
	}
}

// scanDirs are the directories under a root that may hold a project of their
// own: the same ones the tree lists, minus the ones that never hold source.
// The list is short because a scan must answer in milliseconds.
func scanDirs(root string) []string {
	// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil
	}
	var dirs []string
	for _, entry := range entries {
		if !entry.IsDir() || ignoredDirs[entry.Name()] || strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		dirs = append(dirs, filepath.Join(root, entry.Name()))
	}
	sort.Strings(dirs)
	if len(dirs) > 40 {
		dirs = dirs[:40]
	}
	return dirs
}

// collectManifestsAt reads the manifests of one directory.
func collectManifestsAt(root string, facts *Facts, evidence map[string]bool) {
	if path := filepath.Join(root, "package.json"); fileExists(path) {
		evidence["package.json"] = true
		parsePackageJSON(path, facts)
	}
	for _, lock := range []struct{ file, manager string }{
		{"pnpm-lock.yaml", "pnpm"}, {"yarn.lock", "yarn"},
		{"package-lock.json", "npm"}, {"bun.lockb", "bun"},
	} {
		if fileExists(filepath.Join(root, lock.file)) {
			evidence[lock.file] = true
			facts.PackageManagers = append(facts.PackageManagers, lock.manager)
		}
	}
	if path := filepath.Join(root, "go.mod"); fileExists(path) {
		evidence["go.mod"] = true
		parseGoMod(path, facts)
	}
	for _, name := range []string{"requirements.txt", "requirements-dev.txt"} {
		if path := filepath.Join(root, name); fileExists(path) {
			evidence[name] = true
			parseRequirements(path, facts)
		}
	}
	if path := filepath.Join(root, "pyproject.toml"); fileExists(path) {
		evidence["pyproject.toml"] = true
		parsePyproject(path, facts)
	}
	if path := filepath.Join(root, "Cargo.toml"); fileExists(path) {
		evidence["Cargo.toml"] = true
		parseCargoToml(path, facts)
	}
	if path := filepath.Join(root, "pom.xml"); fileExists(path) {
		evidence["pom.xml"] = true
		parsePomXML(path, facts)
	}
	if path := filepath.Join(root, "composer.json"); fileExists(path) {
		evidence["composer.json"] = true
		parseComposerJSON(path, facts)
	}
	if path := filepath.Join(root, "Gemfile"); fileExists(path) {
		evidence["Gemfile"] = true
		parseGemfile(path, facts)
	}
	for _, name := range []string{"build.gradle", "build.gradle.kts"} {
		if path := filepath.Join(root, name); fileExists(path) {
			evidence[name] = true
			facts.Languages = append(facts.Languages, "Java")
			facts.PackageManagers = append(facts.PackageManagers, "gradle")
		}
	}
	projects, _ := filepath.Glob(filepath.Join(root, "*.csproj"))
	for _, path := range projects {
		evidence[filepath.Base(path)] = true
		facts.Languages = append(facts.Languages, "C#")
		parseCsproj(path, facts)
	}
	facts.PackageManagers = unique(facts.PackageManagers)
	facts.Languages = unique(facts.Languages)
}

// parsePackageJSON reads the npm-family manifest.
func parsePackageJSON(path string, facts *Facts) {
	// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	var doc struct {
		Name            string            `json:"name"`
		Description     string            `json:"description"`
		Scripts         map[string]string `json:"scripts"`
		Dependencies    map[string]string `json:"dependencies"`
		DevDependencies map[string]string `json:"devDependencies"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		return
	}
	if doc.Description != "" && facts.Summary == "" {
		facts.Summary = doc.Description
	}
	for name, cmd := range doc.Scripts {
		if facts.Scripts == nil {
			facts.Scripts = map[string]string{}
		}
		facts.Scripts[name] = cmd
	}
	for name, version := range doc.Dependencies {
		facts.Dependencies = append(facts.Dependencies, Dependency{Name: name, Version: version})
	}
	for name, version := range doc.DevDependencies {
		facts.Dependencies = append(facts.Dependencies, Dependency{Name: name, Version: version, Dev: true})
	}
	if len(doc.Dependencies)+len(doc.DevDependencies) > 0 {
		facts.Languages = append(facts.Languages, "JavaScript")
	}
}

// parseGoMod reads the Go module manifest.
func parseGoMod(path string, facts *Facts) {
	// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	facts.Languages = append(facts.Languages, "Go")
	inBlock := false
	for line := range strings.SplitSeq(string(data), "\n") {
		line = strings.TrimSpace(line)
		switch {
		case strings.HasPrefix(line, "require ("):
			inBlock = true
			continue
		case inBlock && line == ")":
			inBlock = false
			continue
		case strings.HasPrefix(line, "require "):
			line = strings.TrimSpace(strings.TrimPrefix(line, "require "))
		case !inBlock:
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 || strings.HasPrefix(fields[0], "//") {
			continue
		}
		facts.Dependencies = append(facts.Dependencies, Dependency{Name: fields[0], Version: fields[1]})
	}
}

// parseRequirements reads a pip requirements file.
func parseRequirements(path string, facts *Facts) {
	// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	facts.Languages = append(facts.Languages, "Python")
	for line := range strings.SplitSeq(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") || strings.HasPrefix(line, "-") {
			continue
		}
		name, version, _ := strings.Cut(line, "==")
		fields := strings.Fields(name)
		if len(fields) == 0 {
			continue
		}
		name = fields[0]
		if name == "" {
			continue
		}
		facts.Dependencies = append(facts.Dependencies, Dependency{Name: name, Version: strings.TrimSpace(version)})
	}
}

var (
	pyprojectName = regexp.MustCompile(`(?m)^\s*name\s*=\s*"([^"]+)"`)
	pyprojectDeps = regexp.MustCompile(`(?m)^\s*"?([A-Za-z0-9][A-Za-z0-9._-]*)"?\s*[><=~!]{1,2}`)
)

// parsePyproject reads the parts of a pyproject a model would want: the
// project name and the dependencies it declares.
func parsePyproject(path string, facts *Facts) {
	// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	text := string(data)
	facts.Languages = append(facts.Languages, "Python")
	if m := pyprojectName.FindStringSubmatch(text); m != nil {
		facts.ManifestProjects = append(facts.ManifestProjects, m[1])
	}
	if idx := strings.Index(text, "dependencies"); idx >= 0 {
		tail := text[idx:]
		if end := strings.Index(tail, "]"); end > 0 {
			tail = tail[:end]
		}
		for _, m := range pyprojectDeps.FindAllStringSubmatch(tail, -1) {
			facts.Dependencies = append(facts.Dependencies, Dependency{Name: m[1]})
		}
	}
}

var cargoSection = regexp.MustCompile(`(?m)^\[(?:[a-z]+\.)?(dependencies|dev-dependencies)\]\s*$`)

// parseCargoToml reads the Rust manifest's package and dependencies.
func parseCargoToml(path string, facts *Facts) {
	// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	text := string(data)
	facts.Languages = append(facts.Languages, "Rust")
	if m := regexp.MustCompile(`(?m)^\s*name\s*=\s*"([^"]+)"`).FindStringSubmatch(text); m != nil {
		facts.ManifestProjects = append(facts.ManifestProjects, m[1])
	}
	section := ""
	for line := range strings.SplitSeq(text, "\n") {
		line = strings.TrimSpace(line)
		if m := cargoSection.FindStringSubmatch(line); m != nil {
			section = m[1]
			continue
		}
		if strings.HasPrefix(line, "[") {
			section = ""
			continue
		}
		if section == "" {
			continue
		}
		m := regexp.MustCompile(`^([A-Za-z0-9_-]+)\s*=\s*"([^"]*)"`).FindStringSubmatch(line)
		if m == nil {
			continue
		}
		facts.Dependencies = append(facts.Dependencies, Dependency{
			Name: m[1], Version: m[2], Dev: section == "dev-dependencies",
		})
	}
}

var (
	pomArtifact = regexp.MustCompile(`(?s)<artifactId>([^<]+)</artifactId>`)
	pomVersion  = regexp.MustCompile(`(?s)<version>([^<]+)</version>`)
)

// parsePomXML reads a Maven manifest for the artifact it builds.
func parsePomXML(path string, facts *Facts) {
	// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	text := string(data)
	facts.Languages = append(facts.Languages, "Java")
	facts.PackageManagers = append(facts.PackageManagers, "maven")
	artifact := pomArtifact.FindStringSubmatch(text)
	if artifact != nil {
		facts.ManifestProjects = append(facts.ManifestProjects, strings.TrimSpace(artifact[1]))
	}
	if version := pomVersion.FindStringSubmatch(text); version != nil {
		if len(facts.ManifestProjects) > 0 {
			facts.ManifestProjects[len(facts.ManifestProjects)-1] += "@" + strings.TrimSpace(version[1])
		}
	}
}

// parseComposerJSON reads a PHP manifest.
func parseComposerJSON(path string, facts *Facts) {
	// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	var doc struct {
		Name        string            `json:"name"`
		Description string            `json:"description"`
		Require     map[string]string `json:"require"`
		RequireDev  map[string]string `json:"require-dev"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		return
	}
	facts.Languages = append(facts.Languages, "PHP")
	facts.PackageManagers = append(facts.PackageManagers, "composer")
	if doc.Description != "" && facts.Summary == "" {
		facts.Summary = doc.Description
	}
	for name, version := range doc.Require {
		facts.Dependencies = append(facts.Dependencies, Dependency{Name: name, Version: version})
	}
	for name, version := range doc.RequireDev {
		facts.Dependencies = append(facts.Dependencies, Dependency{Name: name, Version: version, Dev: true})
	}
}

var gemLine = regexp.MustCompile(`^\s*gem\s+['"]([^'"]+)'`)

// parseGemfile reads a Ruby dependency list.
func parseGemfile(path string, facts *Facts) {
	// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	facts.Languages = append(facts.Languages, "Ruby")
	for line := range strings.SplitSeq(string(data), "\n") {
		if m := gemLine.FindStringSubmatch(line); m != nil {
			facts.Dependencies = append(facts.Dependencies, Dependency{Name: m[1]})
		}
	}
}

var csprojPackage = regexp.MustCompile(`(?s)<PackageReference\s+Include="([^"]+)"(?:\s+Version="([^"]+)")?`)

// parseCsproj reads a .NET project file.
func parseCsproj(path string, facts *Facts) {
	// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	for _, m := range csprojPackage.FindAllStringSubmatch(string(data), -1) {
		facts.Dependencies = append(facts.Dependencies, Dependency{Name: m[1], Version: m[2]})
	}
}

// collectTree records the shape of the project: its top-level directories and
// the directories that hold the code inside them.
func collectTree(root string, facts *Facts) {
	// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
	entries, err := os.ReadDir(root)
	if err != nil {
		return
	}
	var dirs []string
	for _, entry := range entries {
		if !entry.IsDir() || ignoredDirs[entry.Name()] || strings.HasPrefix(entry.Name(), ".") && entry.Name() != DirName {
			continue
		}
		dirs = append(dirs, entry.Name())
	}
	sort.Strings(dirs)
	if len(dirs) > 40 {
		dirs = dirs[:40]
	}
	facts.TopDirs = dirs
	for _, dir := range dirs {
		if dir != "src" && dir != "app" && dir != "lib" && dir != "packages" && dir != "cmd" {
			continue
		}
		// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
		children, err := os.ReadDir(filepath.Join(root, dir))
		if err != nil {
			continue
		}
		var subs []string
		for _, child := range children {
			if !child.IsDir() || ignoredDirs[child.Name()] || strings.HasPrefix(child.Name(), ".") {
				continue
			}
			subs = append(subs, filepath.Join(dir, child.Name()))
		}
		sort.Strings(subs)
		facts.KeyPaths = append(facts.KeyPaths, subs...)
		if len(facts.KeyPaths) >= 30 {
			break
		}
	}
}

// collectLanguages counts the extensions in the project to say what it is
// written in. The budget belongs to a directory, not to the whole tree: one
// deep subtree could spend what the others had left, so each directory under
// the root is counted with a budget of its own, and a file the depth limit
// excludes never spends one.
func collectLanguages(root string, facts *Facts) {
	counts := map[string]int{}
	countRootFiles(root, counts)
	for _, dir := range scanDirs(root) {
		countDirFiles(root, dir, counts)
	}
	ranked := make([]string, 0, len(counts))
	for lang := range counts {
		ranked = append(ranked, lang)
	}
	sort.Slice(ranked, func(i, j int) bool {
		if counts[ranked[i]] != counts[ranked[j]] {
			return counts[ranked[i]] > counts[ranked[j]]
		}
		return ranked[i] < ranked[j]
	})
	if len(ranked) > 5 {
		ranked = ranked[:5]
	}
	facts.Languages = unique(append(facts.Languages, ranked...))
}

// countRootFiles counts the files that sit directly in the root.
func countRootFiles(root string, counts map[string]int) {
	// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
	entries, err := os.ReadDir(root)
	if err != nil {
		return
	}
	files := 0
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		files++
		if files > maxScanFiles {
			return
		}
		countLanguage(filepath.Join(root, entry.Name()), counts)
	}
}

// countDirFiles counts the files of one directory and those under it that the
// depth allows, up to the budget that directory has.
func countDirFiles(root, dir string, counts map[string]int) {
	files := 0
	_ = filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			name := d.Name()
			if path != dir && (ignoredDirs[name] || strings.HasPrefix(name, ".")) {
				return filepath.SkipDir
			}
			// A directory whose files are all too deep to be counted is not
			// walked into at all: the walk would cost and nothing would come
			// of it.
			if path != dir && relDepth(root, path) >= maxTreeDepth {
				return filepath.SkipDir
			}
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return nil
		}
		if strings.Count(filepath.ToSlash(rel), "/") > maxTreeDepth {
			return nil
		}
		files++
		if files > maxScanFiles {
			return filepath.SkipAll
		}
		countLanguage(path, counts)
		return nil
	})
}

// countLanguage counts one file under the language its extension names.
func countLanguage(path string, counts map[string]int) {
	if lang, ok := languageByExt[strings.ToLower(filepath.Ext(path))]; ok {
		counts[lang]++
	}
}

// relDepth is how deep a path sits under the root, counting the separators.
func relDepth(root, path string) int {
	rel, err := filepath.Rel(root, path)
	if err != nil {
		return 0
	}
	return strings.Count(filepath.ToSlash(rel), "/")
}

// collectEntrypoints finds the files a project starts from.
func collectEntrypoints(root string, facts *Facts) {
	for _, candidate := range entryCandidates {
		path := filepath.Join(root, filepath.FromSlash(candidate))
		if fileExists(path) {
			facts.Entrypoints = append(facts.Entrypoints, candidate)
		}
	}
	if len(facts.Entrypoints) == 0 {
		// A Go project keeps its entrypoints under cmd/<name>/main.go.
		matches, _ := filepath.Glob(filepath.Join(root, "cmd", "*", "main.go"))
		sort.Strings(matches)
		for i, match := range matches {
			if i >= 3 {
				break
			}
			rel, err := filepath.Rel(root, match)
			if err != nil {
				continue
			}
			facts.Entrypoints = append(facts.Entrypoints, filepath.ToSlash(rel))
		}
	}
	facts.Entrypoints = unique(facts.Entrypoints)
}

// fingerprint digests what the wiki was built from, so a later scan can tell
// whether the project moved on without re-reading the whole tree.
func fingerprint(root string, facts Facts) string {
	h := sha256.New()
	for _, name := range facts.SourceEvidence {
		// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
		data, err := os.ReadFile(filepath.Join(root, name))
		if err != nil {
			continue
		}
		h.Write([]byte(name))
		h.Write(data)
	}
	for _, dir := range facts.TopDirs {
		h.Write([]byte(dir))
	}
	for _, entry := range facts.Entrypoints {
		// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
		info, err := os.Stat(filepath.Join(root, filepath.FromSlash(entry)))
		if err != nil {
			continue
		}
		h.Write([]byte(entry))
		h.Write([]byte(info.ModTime().UTC().Format("2006-01-02T15:04:05")))
	}
	return "sha256:" + hex.EncodeToString(h.Sum(nil))[:16]
}

// fallbackSummary says what the project is when no manifest said it: its
// stack, its size and where it starts.
func fallbackSummary(facts Facts) string {
	parts := []string{}
	if len(facts.Languages) > 0 {
		parts = append(parts, strings.Join(facts.Languages, "/")+" 项目")
	}
	if len(facts.Entrypoints) > 0 {
		parts = append(parts, "入口 "+facts.Entrypoints[0])
	}
	if len(facts.Dependencies) > 0 {
		parts = append(parts, fmt.Sprintf("%d 个依赖", len(facts.Dependencies)))
	}
	if len(parts) == 0 {
		return ""
	}
	return strings.Join(parts, " · ")
}

func fileExists(path string) bool {
	// codeql[go/path-injection] read-only scan of manifests under the host-selected project root.
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

func unique(values []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(values))
	for _, v := range values {
		if v == "" || seen[v] {
			continue
		}
		seen[v] = true
		out = append(out, v)
	}
	return out
}

func sortedKeys(set map[string]bool) []string {
	out := make([]string, 0, len(set))
	for key := range set {
		out = append(out, key)
	}
	sort.Strings(out)
	return out
}
