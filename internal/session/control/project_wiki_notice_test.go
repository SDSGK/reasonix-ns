package control

import (
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/state/projectwiki"
)

// The reader is told what the project's wiki put in front of the model. A
// handover the model used and the person cannot see is a map the session was
// carrying behind their back: the answers come from it and nothing says so.
func TestWikiInjectionIsToldToTheReader(t *testing.T) {
	root := testenv.TempDir(t)
	if err := projectwiki.Save(root, projectwiki.Facts{
		Summary:   "a small library",
		Languages: []string{"Go"},
	}); err != nil {
		t.Fatal(err)
	}
	sink := &noticeSink{}
	c := New(Options{WorkspaceRoot: root, InjectProjectWiki: true, Sink: sink})
	defer c.Close()

	input := c.Compose("what should I do?")
	if !strings.Contains(input, "<project-wiki>") {
		t.Fatalf("the turn carried no wiki block: %q", input)
	}
	c.announceWikiInjection(input)

	got, ok := sink.lastNotice()
	if !ok {
		t.Fatal("the injection was not reported")
	}
	if got.Code != event.NoticeCodeProjectWikiInjected {
		t.Fatalf("notice code = %q, want %q", got.Code, event.NoticeCodeProjectWikiInjected)
	}
	p, ok := event.DecodeProjectWikiInjection(got.Detail)
	if !ok {
		t.Fatalf("notice detail is not the injection payload: %q", got.Detail)
	}
	if p.Project != filepath.Base(root) {
		t.Fatalf("project = %q, want %q", p.Project, filepath.Base(root))
	}
	if p.Stack != "Go" {
		t.Fatalf("stack = %q, want Go", p.Stack)
	}
}

// A turn that carries no wiki tells the reader nothing: a composition that was
// previewed, abandoned or blocked never handed anything over, and reporting it
// would name a handover that did not happen.
func TestATurnWithoutTheWikiReportsNothing(t *testing.T) {
	root := testenv.TempDir(t)
	if err := projectwiki.Save(root, projectwiki.Facts{Summary: "a small library"}); err != nil {
		t.Fatal(err)
	}
	sink := &noticeSink{}
	c := New(Options{WorkspaceRoot: root, InjectProjectWiki: true, Sink: sink})
	defer c.Close()

	c.Compose("what should I do?")
	c.announceWikiInjection("the request")

	if got, ok := sink.lastNotice(); ok {
		t.Fatalf("a turn without the wiki reported %q", got.Text)
	}
}
