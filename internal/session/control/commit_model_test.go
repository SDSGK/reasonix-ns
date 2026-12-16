package control

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/platform/gitcmd"
	"reasonix/internal/runtime/commitmsg"
)

type recordingDrafter struct {
	answer string
	calls  *int
}

func (d recordingDrafter) Generate(_ context.Context, _ commitmsg.Input) (string, error) {
	*d.calls = *d.calls + 1
	return d.answer, nil
}

// The draft goes to whoever owns the ref named at draft time. Switching the
// session ref must change the drafter on the very next call, while an
// unresolvable ref keeps the boot-time messenger as the compatibility path.
func TestCommitDrafterFollowsTheCurrentModelRef(t *testing.T) {
	bootCalls, liveCalls := 0, 0
	boot := recordingDrafter{answer: "boot", calls: &bootCalls}
	live := recordingDrafter{answer: "live", calls: &liveCalls}
	var seen []string
	c := New(Options{CommitMessenger: boot})
	c.BindCommitDrafterFactory(func(ref string) CommitDrafter {
		seen = append(seen, ref)
		if ref == "provider/live-model" {
			return live
		}
		return nil
	})

	c.modelRef = "provider/boot-era-model"
	if got, err := c.commitDrafter().Generate(context.Background(), commitmsg.Input{}); err != nil || got != "boot" {
		t.Fatalf("unresolved ref: got %q, %v; want the boot messenger", got, err)
	}
	c.modelRef = "provider/live-model"
	if got, err := c.commitDrafter().Generate(context.Background(), commitmsg.Input{}); err != nil || got != "live" {
		t.Fatalf("switched ref: got %q, %v; want the live model", got, err)
	}
	c.modelRef = "provider/another-model"
	if got, err := c.commitDrafter().Generate(context.Background(), commitmsg.Input{}); err != nil || got != "boot" {
		t.Fatalf("second switch: got %q, %v; want the boot messenger", got, err)
	}
	if len(seen) != 3 || seen[0] != "provider/boot-era-model" || seen[1] != "provider/live-model" || seen[2] != "provider/another-model" {
		t.Fatalf("factory refs = %q", seen)
	}
	if bootCalls != 2 || liveCalls != 1 {
		t.Fatalf("drafter calls: boot=%d live=%d; want 2 and 1", bootCalls, liveCalls)
	}
}

func TestProposeCommitUsesLiveModelAndPassesSecretLocations(t *testing.T) {
	root := testenv.TempDir(t)
	gitRun := func(args ...string) {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = root
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	gitRun("init", "-q")
	gitRun("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first")
	repo, err := gitcmd.Open(context.Background(), root)
	if err != nil {
		t.Fatal(err)
	}
	value := "sk-" + "AAAAAAAAAAAAAAAAAAAAAAAA"
	body := "package x\nconst Token = \"" + value + "\"\n"
	if err := os.WriteFile(filepath.Join(root, "settings.go"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	gitRun("add", "settings.go")

	bootCalls, liveCalls := 0, 0
	boot := recordingDrafter{answer: "boot draft", calls: &bootCalls}
	live := recordingDrafter{answer: "live draft", calls: &liveCalls}
	c := New(Options{WorkspaceRoot: root, WorkspaceRepo: repo, CommitMessenger: boot})
	c.modelRef = "provider/live-model"
	c.BindCommitDrafterFactory(func(ref string) CommitDrafter {
		if ref == c.modelRef {
			return live
		}
		return nil
	})

	p, err := c.ProposeCommit(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	if p.Message != "live draft" || bootCalls != 0 || liveCalls != 1 {
		t.Fatalf("draft = %q (boot=%d live=%d); want the live model", p.Message, bootCalls, liveCalls)
	}
	if !p.ContentSecrets {
		t.Fatal("ContentSecrets is false for a credential-shaped added line")
	}
	if len(p.SecretHits) == 0 {
		t.Fatal("SecretHits is empty")
	}
	hit := p.SecretHits[0]
	if hit.Path != "settings.go" || hit.Line != 2 || hit.Reason != "credential_pattern" {
		t.Fatalf("secret hit = %+v; want settings.go:2 credential_pattern", hit)
	}
}

func TestProposeCommitWithoutADrafterReportsNoModel(t *testing.T) {
	root := testenv.TempDir(t)
	cmd := exec.Command("git", "init", "-q")
	cmd.Dir = root
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git init: %v\n%s", err, out)
	}
	cmd = exec.Command("git", "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first")
	cmd.Dir = root
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git commit: %v\n%s", err, out)
	}
	if err := os.WriteFile(filepath.Join(root, "x.go"), []byte("package x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	cmd = exec.Command("git", "add", "x.go")
	cmd.Dir = root
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git add: %v\n%s", err, out)
	}
	repo, err := gitcmd.Open(context.Background(), root)
	if err != nil {
		t.Fatal(err)
	}
	c := New(Options{WorkspaceRoot: root, WorkspaceRepo: repo})
	p, err := c.ProposeCommit(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	if p.DraftFailure != CommitDraftNoModel || p.Message != "" {
		t.Fatalf("draft without a drafter = %q, %q; want no_model and an empty message", p.Message, p.DraftFailure)
	}
	if len(p.Files) != 1 || p.Fingerprint == "" {
		t.Fatalf("the staged set must still be reported: %+v", p)
	}
}
