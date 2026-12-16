package projectwiki

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"

	"reasonix/internal/base/testenv"
)

func sampleDiagrams() []Diagram {
	return []Diagram{
		{Kind: DiagramSequence, Title: "登录时序", Mermaid: "sequenceDiagram\n  A->>B: login"},
		{Kind: DiagramArchitecture, Title: "总体架构", Mermaid: "flowchart TD\n  A-->B"},
		{Kind: DiagramFlow, Title: "启动流程", Mermaid: "flowchart LR\n  start-->run"},
	}
}

func docOf(t *testing.T, root string) string {
	t.Helper()
	data, err := os.ReadFile(DocPath(root))
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

// The document is where the full diagrams live: three titled Mermaid blocks,
// in the order the host promises, whatever order the model wrote them in.
func TestRenderWritesAllThreeDiagramKinds(t *testing.T) {
	facts := Facts{Schema: Schema, Summary: "一个项目"}
	facts.SetDiagrams(sampleDiagrams())
	doc := Render(facts)
	for _, want := range []string{
		"## 架构图：总体架构", "```mermaid\nflowchart TD\n  A-->B\n```",
		"## 流程图：启动流程", "```mermaid\nflowchart LR\n  start-->run\n```",
		"## 时序图：登录时序", "```mermaid\nsequenceDiagram\n  A->>B: login\n```",
	} {
		if !strings.Contains(doc, want) {
			t.Errorf("rendered wiki missing %q:\n%s", want, doc)
		}
	}
	if n := strings.Count(doc, "```mermaid"); n != 3 {
		t.Fatalf("mermaid blocks = %d, want 3", n)
	}
}

// A model's answer is untrusted shape, not a schema: kinds it does not know,
// entries it cannot draw and duplicates must not reach a reader.
func TestSetDiagramsUsesFixedOrderAndDropsWhatItCannotDraw(t *testing.T) {
	facts := Facts{}
	facts.SetDiagrams([]Diagram{
		{Kind: "unknown", Title: "忽略", Mermaid: "flowchart TD\n X"},
		{Kind: DiagramFlow, Title: "   ", Mermaid: "  flowchart LR\n A-->B  "},
		{Kind: DiagramArchitecture, Title: "原架构", Mermaid: "flowchart TD\n A-->B"},
		{Kind: DiagramArchitecture, Title: "覆盖", Mermaid: "flowchart TD\n C-->D"},
		{Kind: DiagramSequence, Title: "无源码", Mermaid: "   "},
	})
	if len(facts.Diagrams) != 2 {
		t.Fatalf("diagrams = %+v, want architecture and flow only", facts.Diagrams)
	}
	if facts.Diagrams[0].Kind != DiagramArchitecture || facts.Diagrams[0].Title != "覆盖" {
		t.Fatalf("first diagram = %+v, want the last architecture", facts.Diagrams[0])
	}
	if facts.Diagrams[1].Kind != DiagramFlow {
		t.Fatalf("second diagram = %+v, want flow", facts.Diagrams[1])
	}
}

// The turn gets the index and the pointer, never the source: a model that
// needs a diagram reads the file, the budget is not spent on a picture it may
// never look at.
func TestBlockForIndexesDiagramsWithoutMermaidSource(t *testing.T) {
	facts := Facts{Schema: Schema, ProjectRoot: "/tmp/demo"}
	facts.SetDiagrams(sampleDiagrams())
	block := Block(facts)
	want := "图表: 架构图=总体架构; 流程图=启动流程; 时序图=登录时序；全文见 " + filepath.Join(DirName, DocName)
	if !strings.Contains(block, want) {
		t.Fatalf("block has no diagram index %q:\n%s", want, block)
	}
	for _, d := range facts.Diagrams {
		if strings.Contains(block, d.Mermaid) {
			t.Fatalf("mermaid source leaked into the turn block: %q", block)
		}
	}
	if strings.Contains(block, "```") {
		t.Fatalf("a code fence leaked into the turn block: %q", block)
	}
}

// Long titles from a model cannot push the block past its budget: the index is
// cut to short labels and the pointer still survives truncation.
func TestBlockStaysWithinBudgetWithLongDiagramTitles(t *testing.T) {
	facts := Facts{
		Schema: Schema, ProjectRoot: "/tmp/demo",
		Summary: strings.Repeat("述", SummaryLimit),
	}
	facts.SetDiagrams([]Diagram{
		{Kind: DiagramArchitecture, Title: strings.Repeat("架", 500), Mermaid: "flowchart TD\n A-->B"},
		{Kind: DiagramFlow, Title: strings.Repeat("流", 500), Mermaid: "flowchart LR\n A-->B"},
		{Kind: DiagramSequence, Title: strings.Repeat("时", 500), Mermaid: "sequenceDiagram\n A->>B: x"},
	})
	block := BlockFor(facts, true)
	if n := utf8.RuneCountInString(block); n > InjectLimit {
		t.Fatalf("block is %d chars, budget is %d", n, InjectLimit)
	}
	if !strings.Contains(block, filepath.Join(DirName, DocName)) {
		t.Fatalf("the full-wiki pointer did not survive truncation: %q", block)
	}
	if !strings.Contains(block, "图表:") {
		t.Fatalf("the diagram index did not survive truncation: %q", block)
	}
}

// A wiki written before diagrams existed still loads and renders: the new
// field is optional, and nothing in the block hints at a diagram that is not
// there.
func TestLoadAcceptsAnOldWikiWithoutDiagrams(t *testing.T) {
	root := testenv.TempDir(t)
	raw, err := json.Marshal(map[string]any{
		"schema": Schema, "project_root": root, "summary": "旧摘要",
	})
	if err != nil {
		t.Fatal(err)
	}
	write(t, MetaPath(root), string(raw))
	facts, ok, err := Load(root)
	if err != nil || !ok {
		t.Fatalf("load: ok=%v err=%v", ok, err)
	}
	if facts.Diagrams != nil {
		t.Fatalf("old wiki has diagrams = %+v", facts.Diagrams)
	}
	if strings.Contains(Render(facts), "```mermaid") {
		t.Fatal("an old wiki renders a diagram block")
	}
	if strings.Contains(Block(facts), "图表:") {
		t.Fatalf("an old wiki indexes a diagram: %q", Block(facts))
	}
}

// The diagrams travel through the same lock as the narrative: the old writer
// leaves them alone, the new writer can replace or clear them, and the
// document on disk always agrees with the facts.
func TestUpdateSummaryWithDiagramsRoundTrip(t *testing.T) {
	root := testenv.TempDir(t)
	if err := Save(root, Facts{Schema: Schema, Summary: "原始"}); err != nil {
		t.Fatal(err)
	}

	got, err := UpdateSummaryWithDiagrams(root, "新的叙述", sampleDiagrams())
	if err != nil {
		t.Fatal(err)
	}
	if got.Summary != "新的叙述" || len(got.Diagrams) != 3 {
		t.Fatalf("update = %+v", got)
	}
	stored, ok, err := Load(root)
	if err != nil || !ok || len(stored.Diagrams) != 3 || stored.Summary != "新的叙述" {
		t.Fatalf("stored: ok=%v err=%v facts=%+v", ok, err, stored)
	}
	if n := strings.Count(docOf(t, root), "```mermaid"); n != 3 {
		t.Fatalf("document has %d diagrams, want 3", n)
	}

	if _, err := UpdateSummary(root, "只改叙述"); err != nil {
		t.Fatal(err)
	}
	stored, _, _ = Load(root)
	if stored.Summary != "只改叙述" || len(stored.Diagrams) != 3 {
		t.Fatalf("UpdateSummary changed the diagrams: %+v", stored)
	}

	if _, err := UpdateSummaryWithDiagrams(root, "清空图", nil); err != nil {
		t.Fatal(err)
	}
	stored, _, _ = Load(root)
	if len(stored.Diagrams) != 0 {
		t.Fatalf("an explicit empty set did not clear the diagrams: %+v", stored.Diagrams)
	}
	if strings.Contains(docOf(t, root), "```mermaid") {
		t.Fatal("the document still draws a diagram after the diagrams were cleared")
	}
}

// A rescan can rebuild stack and dependencies but not a picture a model drew.
// The refresh path does not know about diagrams, so the writer keeps them.
func TestRefreshKeepsDiagrams(t *testing.T) {
	root := testenv.TempDir(t)
	write(t, filepath.Join(root, "go.mod"), "module demo\n\ngo 1.22\n")
	facts, err := Scan(root)
	if err != nil {
		t.Fatal(err)
	}
	facts.SetSummary("模型写的")
	facts.SetDiagrams(sampleDiagrams())
	if err := Save(root, facts); err != nil {
		t.Fatal(err)
	}

	write(t, filepath.Join(root, "go.mod"), "module demo\n\ngo 1.22\n\nrequire example.com/x v1.0.0\n")
	if _, ok, err := Refresh(root); err != nil || !ok {
		t.Fatalf("refresh: ok=%v err=%v", ok, err)
	}
	stored, ok, err := Load(root)
	if err != nil || !ok || len(stored.Diagrams) != 3 {
		t.Fatalf("stored after refresh: ok=%v err=%v facts=%+v", ok, err, stored)
	}
	if n := strings.Count(docOf(t, root), "```mermaid"); n != 3 {
		t.Fatalf("document after refresh has %d diagrams, want 3", n)
	}
}
