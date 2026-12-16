package projectwiki

import (
	"path/filepath"
	"strings"
)

// The three diagrams a model is asked to draw for a project. Their names are
// part of the front-end contract, so they stay ASCII and stable.
const (
	DiagramArchitecture = "architecture"
	DiagramFlow         = "flow"
	DiagramSequence     = "sequence"
)

// DiagramKinds is the fixed order diagrams are written in, so the same wiki
// always produces the same document and the same index line.
var DiagramKinds = []string{DiagramArchitecture, DiagramFlow, DiagramSequence}

// DiagramLimit bounds one diagram's Mermaid source: a wiki is an orientation
// aid, not a place to paste a whole book.
const DiagramLimit = 6000

// Diagram is one Mermaid diagram a model drew for the project.
type Diagram struct {
	Kind    string `json:"kind"`
	Title   string `json:"title"`
	Mermaid string `json:"mermaid"`
}

// SetDiagrams stores the diagrams in a fixed order. A kind written twice keeps
// its last value; unknown kinds and entries with no source are dropped. An
// empty input still produces a non-nil empty slice, which callers use to mean
// "cleared" — as opposed to a nil slice, which means "not supplied".
func (f *Facts) SetDiagrams(diagrams []Diagram) {
	byKind := make(map[string]Diagram, len(diagrams))
	for _, d := range diagrams {
		kind := strings.TrimSpace(d.Kind)
		title := strings.TrimSpace(d.Title)
		mermaid := strings.TrimSpace(d.Mermaid)
		if mermaid == "" {
			continue
		}
		byKind[kind] = Diagram{
			Kind:    kind,
			Title:   cutRunes(title, 200),
			Mermaid: cutRunes(mermaid, DiagramLimit),
		}
	}
	out := make([]Diagram, 0, len(DiagramKinds))
	for _, kind := range DiagramKinds {
		if d, ok := byKind[kind]; ok {
			out = append(out, d)
		}
	}
	f.Diagrams = out
}

// diagramLabel is the reader-facing name of a kind. The wiki document and the
// injected index use the same Chinese labels as the rest of Render/Block.
func diagramLabel(kind string) string {
	switch kind {
	case DiagramArchitecture:
		return "架构图"
	case DiagramFlow:
		return "流程图"
	case DiagramSequence:
		return "时序图"
	default:
		return kind
	}
}

// writeDiagrams appends each diagram as a titled Mermaid block. The full source
// lives here in the document; the turn block only carries the index below.
func writeDiagrams(b *strings.Builder, diagrams []Diagram) {
	for _, d := range diagrams {
		title := strings.TrimSpace(d.Title)
		if title == "" {
			title = diagramLabel(d.Kind)
		}
		b.WriteString("\n## " + diagramLabel(d.Kind) + "：" + title + "\n\n")
		b.WriteString("```mermaid\n" + strings.TrimSpace(d.Mermaid) + "\n```\n")
	}
}

// DiagramIndex is the one line a turn carries about the diagrams: what exists
// and where to read it. The Mermaid source is deliberately not part of it.
func (f Facts) DiagramIndex() string {
	if len(f.Diagrams) == 0 {
		return ""
	}
	parts := make([]string, 0, len(f.Diagrams))
	for _, d := range f.Diagrams {
		title := strings.TrimSpace(d.Title)
		if title == "" {
			title = diagramLabel(d.Kind)
		}
		parts = append(parts, diagramLabel(d.Kind)+"="+cutRunes(title, 80))
	}
	return "图表: " + strings.Join(parts, "; ") + "；全文见 " + filepath.Join(DirName, DocName)
}
