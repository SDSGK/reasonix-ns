// Package projectwiki holds a project's wiki: the compact, machine-generated
// map of what a project is — its stack, its dependencies, its shape — kept next
// to the project so a new session can start from it instead of scanning the
// tree again.
//
// The wiki is a cache of facts, never an authority: the host writes it, the
// model reads it as an orientation aid, and it is always allowed to be stale.
// Nothing here executes a project script; the scan only reads files.
package projectwiki

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"reasonix/internal/base/filelock"
	"reasonix/internal/base/fileutil"
)

const (
	// DirName is the project-local directory the wiki lives in, beside the
	// other host-owned project files (.reasonix/settings.json).
	DirName = ".reasonix"
	// DocName is the rendered wiki a human or the model reads.
	DocName = "wiki.md"
	// MetaName is the structured wiki the host reads.
	MetaName = "wiki.json"
	// Schema is the current facts layout; a mismatch means the file was
	// written by another version and is ignored rather than half-read.
	Schema = 1
	// InjectLimit is the character budget of the injected block. The full
	// wiki stays on disk, so a project too big for the budget loses detail,
	// not its file.
	InjectLimit = 6000
	// SummaryLimit is the character budget of the narrative a model may write
	// into a wiki: it is prose for orientation, not a document of its own.
	SummaryLimit = 2000
)

// Dependency is one declared dependency of the project.
type Dependency struct {
	Name    string `json:"name"`
	Version string `json:"version,omitempty"`
	Dev     bool   `json:"dev,omitempty"`
}

// Facts is everything the scan learned about a project, plus what the
// summary model added on top.
type Facts struct {
	Schema           int               `json:"schema"`
	ProjectRoot      string            `json:"project_root"`
	GeneratedAt      time.Time         `json:"generated_at"`
	Generator        string            `json:"generator"`
	Summary          string            `json:"summary,omitempty"`
	Diagrams         []Diagram         `json:"diagrams,omitempty"`
	Languages        []string          `json:"languages,omitempty"`
	PackageManagers  []string          `json:"package_managers,omitempty"`
	Entrypoints      []string          `json:"entrypoints,omitempty"`
	Dependencies     []Dependency      `json:"dependencies,omitempty"`
	Scripts          map[string]string `json:"scripts,omitempty"`
	TopDirs          []string          `json:"top_dirs,omitempty"`
	KeyPaths         []string          `json:"key_paths,omitempty"`
	Conventions      []string          `json:"conventions,omitempty"`
	Fingerprint      string            `json:"fingerprint,omitempty"`
	SourceEvidence   []string          `json:"source_evidence,omitempty"`
	ManifestProjects []string          `json:"manifest_projects,omitempty"`
}

// SetSummary puts a narrative into the facts, cut to the budget on a character
// boundary. It is the only door a model's prose comes through: the structured
// fields beside it are the scan's, and stay the scan's.
func (f *Facts) SetSummary(text string) {
	f.Summary = cutRunes(strings.TrimSpace(text), SummaryLimit)
}

// Dir is the project-local directory the wiki lives in.
func Dir(root string) string { return filepath.Join(root, DirName) }

// DocPath is the rendered wiki.
func DocPath(root string) string { return filepath.Join(Dir(root), DocName) }

// MetaPath is the structured wiki.
func MetaPath(root string) string { return filepath.Join(Dir(root), MetaName) }

// Load reads the wiki of a project. The second result reports whether a
// usable wiki was there: a missing file, an unreadable one and a file written
// by another schema are all "no wiki", because every caller can do without it.
func Load(root string) (Facts, bool, error) {
	if strings.TrimSpace(root) == "" {
		return Facts{}, false, nil
	}
	// codeql[go/path-injection] read-only project scan under the host-selected root
	data, err := os.ReadFile(MetaPath(root))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return Facts{}, false, nil
		}
		return Facts{}, false, err
	}
	var facts Facts
	if err := json.Unmarshal(data, &facts); err != nil {
		return Facts{}, false, nil
	}
	if facts.Schema != Schema {
		return Facts{}, false, nil
	}
	return facts, true, nil
}

// Save writes the wiki of a project: the rendered document first, the
// structured facts second, so a crash between the two leaves the previous
// structured facts in charge rather than a document nothing agrees with. Every
// writer goes through the wiki's lock, so a manual regeneration and a
// background refresh cannot interleave those two files.
func Save(root string, facts Facts) error {
	if strings.TrimSpace(root) == "" {
		return errors.New("projectwiki: empty project root")
	}
	facts.Schema = Schema
	facts.ProjectRoot = root
	if facts.GeneratedAt.IsZero() {
		facts.GeneratedAt = time.Now()
	}
	// codeql[go/path-injection] read-only project scan under the host-selected root
	if err := os.MkdirAll(Dir(root), 0o755); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), lockTimeout)
	defer cancel()
	release, err := filelock.Acquire(ctx, lockPath(root))
	if err != nil {
		return err
	}
	defer release()
	return saveLocked(root, facts)
}

// saveLocked writes the two files of a wiki whose lock the caller already holds.
func saveLocked(root string, facts Facts) error {
	if facts.Diagrams == nil {
		// A rescan cannot redraw a model's diagrams, any more than its
		// narrative. Bring no diagrams: keep the stored ones. Bring an
		// explicit set, even an empty one: the caller has spoken.
		if stored, ok, err := Load(root); err == nil && ok && stored.Diagrams != nil {
			facts.Diagrams = stored.Diagrams
		}
	}
	doc := []byte(Render(facts))
	if err := fileutil.AtomicWriteFile(DocPath(root), doc, 0o644); err != nil {
		return err
	}
	meta, err := json.MarshalIndent(facts, "", "  ")
	if err != nil {
		return err
	}
	return fileutil.AtomicWriteFile(MetaPath(root), append(meta, '\n'), 0o644)
}

// Render writes the document a human reads and the model may open: a fixed
// layout, so two wikis of the same project differ only in their facts and a
// diff between them stays readable.
func Render(f Facts) string {
	var b strings.Builder
	b.WriteString("# 项目 Wiki\n\n")
	if f.Summary != "" {
		b.WriteString(f.Summary + "\n\n")
	}
	writeDiagrams(&b, f.Diagrams)
	writeSection(&b, "技术栈", joinNonEmpty(f.Languages, " · "))
	writeSection(&b, "包管理器", strings.Join(f.PackageManagers, ", "))
	writeSection(&b, "入口", strings.Join(f.Entrypoints, ", "))
	writeSection(&b, "目录", strings.Join(f.TopDirs, ", "))
	writeSection(&b, "关键路径", strings.Join(f.KeyPaths, ", "))
	if len(f.Dependencies) > 0 {
		b.WriteString("\n## 依赖\n\n")
		for _, dep := range f.Dependencies {
			line := "- " + dep.Name
			if dep.Version != "" {
				line += "@" + dep.Version
			}
			if dep.Dev {
				line += "（dev）"
			}
			b.WriteString(line + "\n")
		}
	}
	if len(f.Scripts) > 0 {
		b.WriteString("\n## 脚本\n\n")
		names := make([]string, 0, len(f.Scripts))
		for name := range f.Scripts {
			names = append(names, name)
		}
		sort.Strings(names)
		for _, name := range names {
			b.WriteString("- " + name + ": " + f.Scripts[name] + "\n")
		}
	}
	writeSection(&b, "约定", strings.Join(f.Conventions, "; "))
	b.WriteString("\n## 元信息\n\n")
	b.WriteString("- 生成时间: " + f.GeneratedAt.Format("2006-01-02 15:04") + "\n")
	b.WriteString("- 生成器: " + f.Generator + "\n")
	if f.Fingerprint != "" {
		b.WriteString("- 指纹: " + f.Fingerprint + "\n")
	}
	return b.String()
}

func writeSection(b *strings.Builder, title, body string) {
	if strings.TrimSpace(body) == "" {
		return
	}
	b.WriteString("\n## " + title + "\n\n")
	b.WriteString(body + "\n")
}

// Block renders the orientation block injected into a turn. It is a
// summary, not the wiki: the full document stays on disk and the model is
// told where to find it, so the budget is spent on what a model cannot
// infer cheaply.
func Block(f Facts) string { return BlockFor(f, false) }

// BlockFor renders the block, saying so when the project has moved on since the
// scan: a map that quietly misdescribes a project is worse than one that admits
// its age.
func BlockFor(f Facts, stale bool) string {
	var head strings.Builder
	name := filepath.Base(f.ProjectRoot)
	if name == "" || name == "." {
		name = "project"
	}
	head.WriteString("项目: " + name)
	if f.ProjectRoot != "" {
		head.WriteString("（" + f.ProjectRoot + "）")
	}
	head.WriteString("\n")
	if f.Summary != "" {
		head.WriteString("用途: " + f.Summary + "\n")
	}
	if len(f.Languages) > 0 {
		head.WriteString("技术栈: " + strings.Join(f.Languages, "/") + "\n")
	}
	if len(f.PackageManagers) > 0 {
		head.WriteString("包管理器: " + strings.Join(f.PackageManagers, ", ") + "\n")
	}
	if len(f.Entrypoints) > 0 {
		head.WriteString("入口: " + strings.Join(f.Entrypoints, ", ") + "\n")
	}
	if len(f.TopDirs) > 0 {
		head.WriteString("目录: " + strings.Join(f.TopDirs, ", ") + "\n")
	}
	if len(f.KeyPaths) > 0 {
		head.WriteString("关键路径: " + strings.Join(f.KeyPaths, ", ") + "\n")
	}
	if len(f.Dependencies) > 0 {
		head.WriteString("关键依赖: " + strings.Join(dependencyNames(f.Dependencies, 20), ", ") + "\n")
	}
	if len(f.Scripts) > 0 {
		head.WriteString("构建/测试: " + strings.Join(scriptNames(f.Scripts), " · ") + "\n")
	}
	if len(f.Conventions) > 0 {
		head.WriteString("约定: " + strings.Join(conventionNames(f.Conventions), "; ") + "\n")
	}
	var tail strings.Builder
	if stale {
		tail.WriteString("注意: 项目在上次扫描后有改动，此信息可能陈旧；需要时请自行 read_file 或重新扫描。\n")
	}
	// Only the index travels in the turn: titles and a pointer. The Mermaid
	// source stays in the document, where a model can read it if it needs it.
	if index := f.DiagramIndex(); index != "" {
		tail.WriteString(index + "\n")
	}
	// The pointer to the full wiki is the one line that must survive every
	// truncation: without it the model cannot ask for the rest.
	tail.WriteString("（完整 wiki: " + filepath.Join(DirName, DocName) + "，需要时自行 read_file）\n")
	if !f.GeneratedAt.IsZero() {
		tail.WriteString("生成时间: " + f.GeneratedAt.Format("2006-01-02 15:04") + "\n")
	}
	headText, tailText := head.String(), tail.String()
	if utf8.RuneCountInString(headText)+utf8.RuneCountInString(tailText) <= InjectLimit {
		return headText + tailText
	}
	return truncateBlock(headText, tailText)
}

// truncateBlock drops whole trailing sections until the block fits the
// budget. The head — identity, stack, entrypoints — is what a model needs
// first, so it is never dropped, and the tail that points at the full
// wiki always stays.
func truncateBlock(head, tail string) string {
	sections := []string{"约定: ", "构建/测试: ", "关键依赖: ", "关键路径: ", "目录: "}
	for _, marker := range sections {
		if utf8.RuneCountInString(head)+utf8.RuneCountInString(tail) <= InjectLimit {
			return head + tail
		}
		if i := strings.Index(head, "\n"+marker); i >= 0 {
			head = head[:i+1]
		}
	}
	if utf8.RuneCountInString(head)+utf8.RuneCountInString(tail) > InjectLimit {
		room := max(InjectLimit-utf8.RuneCountInString(tail), 0)
		if room < utf8.RuneCountInString(head) {
			head = cutRunes(head, room)
		}
	}
	return head + tail
}

// cutRunes cuts a string to at most n characters, on a character boundary.
func cutRunes(s string, n int) string {
	if n <= 0 {
		return ""
	}
	count := 0
	for i := range s {
		if count == n {
			return s[:i]
		}
		count++
	}
	return s
}

func dependencyNames(deps []Dependency, limit int) []string {
	names := make([]string, 0, len(deps))
	seen := map[string]bool{}
	for _, dep := range deps {
		if len(names) >= limit {
			break
		}
		name := dep.Name
		if dep.Version != "" {
			name += "@" + dep.Version
		}
		// A project that names the same package twice does not learn more the
		// second time, and the block has room for what it does not say.
		if seen[name] {
			continue
		}
		seen[name] = true
		names = append(names, name)
	}
	return names
}

// conventionNames keeps the conventions a project states once each: the same
// line said twice is one line, and the block has room for another.
func conventionNames(conventions []string) []string {
	names := make([]string, 0, len(conventions))
	seen := map[string]bool{}
	for _, c := range conventions {
		text := strings.TrimSpace(c)
		if text == "" || seen[text] {
			continue
		}
		seen[text] = true
		names = append(names, text)
	}
	return names
}

// scriptNames keeps the scripts a model would actually run, in a fixed order,
// so the same project always produces the same block.
func scriptNames(scripts map[string]string) []string {
	order := []string{"dev", "start", "build", "test", "lint", "typecheck", "preview", "serve"}
	names := make([]string, 0, len(scripts))
	for _, name := range order {
		cmd, ok := scripts[name]
		if !ok || strings.TrimSpace(cmd) == "" {
			continue
		}
		names = append(names, name+"="+cmd)
	}
	if len(names) == 0 {
		all := make([]string, 0, len(scripts))
		for name := range scripts {
			all = append(all, name)
		}
		sort.Strings(all)
		for _, name := range all {
			if len(names) >= 8 {
				break
			}
			names = append(names, name+"="+scripts[name])
		}
	}
	return names
}

func joinNonEmpty(values []string, sep string) string {
	out := make([]string, 0, len(values))
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			out = append(out, v)
		}
	}
	return strings.Join(out, sep)
}

// Description is the one-line summary a project menu shows next to the
// generated time.
func Description(f Facts) string {
	if f.Summary != "" {
		return f.Summary
	}
	if len(f.Languages) > 0 {
		return strings.Join(f.Languages, "/")
	}
	return fmt.Sprintf("%d 个依赖", len(f.Dependencies))
}
