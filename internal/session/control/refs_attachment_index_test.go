package control

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
)

func TestAttachmentIndexTokenMapsOnlyCleanNames(t *testing.T) {
	cases := map[string]string{
		"//2026-12-30-000001.png/":  ".reasonix/attachments/2026-12-30-000001.png",
		"//2026-12-30-000002.md/":   ".reasonix/attachments/2026-12-30-000002.md",
		"//../secret/":              "//../secret/",
		"//nested/name.png/":        "//nested/name.png/",
		"//.hidden/":                "//.hidden/",
		"//2026-12-30-000001.png":   "//2026-12-30-000001.png",
		"@//2026-12-30-000001.png/": "@//2026-12-30-000001.png/",
		"// /":                      "// /",
	}
	for in, want := range cases {
		if got := attachmentIndexToken(in); got != want {
			t.Fatalf("attachmentIndexToken(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestAttachmentPlaceholderResolvesInsideTheAttachmentStore(t *testing.T) {
	workspace := testenv.TempDir(t)
	dir := filepath.Join(workspace, ".reasonix", "attachments")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "2026-12-30-000001.png"), mustBase64(t, tinyPNG), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "2026-12-30-000002.md"), []byte("pasted notes"), 0o644); err != nil {
		t.Fatal(err)
	}

	c := &Controller{controllerDeps: controllerDeps{workspaceRoot: workspace}}
	refs := c.detectRefs("看 @//2026-12-30-000001.png/ 和 @//2026-12-30-000002.md/ 以及 @//2026-12-30-000099.png/")
	if len(refs) != 2 {
		t.Fatalf("detectRefs = %+v, want only the two stored placeholders", refs)
	}
	if refs[0].kind != refImage || refs[0].path != ".reasonix/attachments/2026-12-30-000001.png" {
		t.Fatalf("image placeholder ref = %+v", refs[0])
	}
	if refs[1].kind != refFile || refs[1].path != ".reasonix/attachments/2026-12-30-000002.md" {
		t.Fatalf("text placeholder ref = %+v", refs[1])
	}

	block, errs := c.ResolveRefs(context.Background(), "看 @//2026-12-30-000002.md/")
	if len(errs) != 0 {
		t.Fatalf("ResolveRefs errors = %v", errs)
	}
	if !strings.Contains(block, `<file path=".reasonix/attachments/2026-12-30-000002.md">`) || !strings.Contains(block, "pasted notes") {
		t.Fatalf("text placeholder did not inject the stored file:\n%s", block)
	}
}

func TestMalformedAttachmentPlaceholdersStayLiteral(t *testing.T) {
	workspace := testenv.TempDir(t)
	if err := os.MkdirAll(filepath.Join(workspace, ".reasonix", "attachments"), 0o755); err != nil {
		t.Fatal(err)
	}
	c := &Controller{controllerDeps: controllerDeps{workspaceRoot: workspace}}
	line := "看看 @//2026-12-30-000001.png 和 @//../attachments/x.png/ 以及 @//a/b.png/"
	if refs := c.detectRefs(line); len(refs) != 0 {
		t.Fatalf("detectRefs = %+v, want malformed placeholders ignored", refs)
	}
	if block, errs := c.ResolveRefs(context.Background(), line); block != "" || len(errs) != 0 {
		t.Fatalf("ResolveRefs = %q, %v; want empty block and no errors", block, errs)
	}
}

func TestInlinePlaceholdersResolveWhenProseTouchesThem(t *testing.T) {
	workspace := testenv.TempDir(t)
	dir := filepath.Join(workspace, ".reasonix", "attachments")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "2026-12-31-000015.png"), mustBase64(t, tinyPNG), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "2026-12-31-000016.json"), []byte(`{"ok":true}`), 0o644); err != nil {
		t.Fatal(err)
	}
	c := &Controller{controllerDeps: controllerDeps{workspaceRoot: workspace}}
	line := "测试 @//2026-12-31-000015.png/ok 和 @//2026-12-31-000016.json/11 还有 @//2026-12-31-000015.png/@//2026-12-31-000016.json/"
	refs := c.detectRefs(line)
	if len(refs) != 2 {
		t.Fatalf("detectRefs = %+v, want the image and the text placeholder once each", refs)
	}
	if refs[0].kind != refImage || refs[0].path != ".reasonix/attachments/2026-12-31-000015.png" {
		t.Fatalf("image ref = %+v", refs[0])
	}
	if refs[1].kind != refFile || refs[1].path != ".reasonix/attachments/2026-12-31-000016.json" {
		t.Fatalf("text ref = %+v", refs[1])
	}
	stored := c.StoredAttachments(line)
	if len(stored) != 1 || stored[0].Path != ".reasonix/attachments/2026-12-31-000015.png" {
		t.Fatalf("StoredAttachments = %+v, want the touched image placeholder", stored)
	}
	block, errs := c.ResolveRefs(context.Background(), line)
	if len(errs) != 0 {
		t.Fatalf("ResolveRefs errors = %v", errs)
	}
	if !strings.Contains(block, `<file path=".reasonix/attachments/2026-12-31-000016.json">`) || !strings.Contains(block, `{"ok":true}`) {
		t.Fatalf("touched text placeholder did not inject the stored file:\n%s", block)
	}
}

func TestStoredAttachmentsUnderstandsInlinePlaceholders(t *testing.T) {
	workspace := testenv.TempDir(t)
	dir := filepath.Join(workspace, ".reasonix", "attachments")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "2026-12-30-000001.png"), mustBase64(t, tinyPNG), 0o644); err != nil {
		t.Fatal(err)
	}
	c := &Controller{controllerDeps: controllerDeps{workspaceRoot: workspace}}
	stored := c.StoredAttachments("看 @//2026-12-30-000001.png/")
	if len(stored) != 1 || stored[0].Path != ".reasonix/attachments/2026-12-30-000001.png" {
		t.Fatalf("StoredAttachments = %+v, want the placeholder's stored image", stored)
	}
}
