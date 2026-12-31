import { describe, expect, it } from "vitest";
import {
  attachmentNameFromPath, attachmentRefLabel, attachmentRefNamesInText, attachmentRefPath, attachmentRefToken,
  isAttachmentRefName, isImageAttachmentName, splitAttachmentRefs,
} from "./attachment_refs";
import { insertRef, reconcile, split } from "./skillchips";

describe("attachment reference placeholders", () => {
  it("builds the token, label, store path and name from one filename", () => {
    const name = "2026-12-30-000001.png";
    expect(attachmentRefToken(name)).toBe("@//2026-12-30-000001.png/");
    expect(attachmentRefLabel(name)).toBe(".2026-12-30-000001.png");
    expect(attachmentRefPath(name)).toBe(".reasonix/attachments/2026-12-30-000001.png");
    expect(attachmentNameFromPath(".reasonix\\attachments\\2026-12-30-000001.png")).toBe(name);
    expect(isImageAttachmentName(name)).toBe(true);
    expect(isImageAttachmentName("2026-12-30-000002.md")).toBe(false);
  });

  it.each(["2026-12-30-000001.png", "legacy-report.pdf", "a", "name_with.dots.v2.md"])("accepts clean filename %s", (name) => {
    expect(isAttachmentRefName(name)).toBe(true);
  });

  it.each(["", ".hidden", "..", "../x", "a/b", "a b", "a..b", "-dash", "a\nb", "2026-12-30-000001.png\n"])("rejects unsafe name %j", (name) => {
    expect(isAttachmentRefName(name)).toBe(false);
  });

  it("splits several placeholders mixed with prose", () => {
    const parts = splitAttachmentRefs("看图 @//2026-12-30-000001.png/ 和文本@//2026-12-30-000002.md/ 可以吗");
    expect(parts).toEqual([
      "看图 ",
      { kind: "ref", name: "2026-12-30-000001.png", token: "@//2026-12-30-000001.png/", at: 3 },
      " 和文本",
      { kind: "ref", name: "2026-12-30-000002.md", token: "@//2026-12-30-000002.md/", at: 32 },
      " 可以吗",
    ]);
    expect(attachmentRefNamesInText("看图 @//2026-12-30-000001.png/ @//2026-12-30-000001.png/ @//2026-12-30-000002.md/"))
      .toEqual(["2026-12-30-000001.png", "2026-12-30-000002.md"]);
  });

  it("leaves malformed placeholders as plain text", () => {
    for (const line of [
      "@//../secret/", "@//a/b/", "@//2026-12-30-000001.png", "@//.hidden/", "@//a b/", "mail@//2026-12-30-000001.png/",
      "@//2026-12-30-000001.png//", "@//2026-12-30-000001.png/x",
    ]) {
      const parts = splitAttachmentRefs(line);
      expect(parts).toEqual([line]);
    }
  });
});

describe("attachment chips in the composer text", () => {
  it("inserts a token at the caret with separating spaces and keeps it on submit", () => {
    const r = insertRef("前文后文", 2, [], "2026-12-30-000001.png");
    expect(r.text).toBe("前文 @//2026-12-30-000001.png/ 后文");
    expect(r.chips).toEqual([{ name: "2026-12-30-000001.png", kind: "attachment", at: 3 }]);
    expect(r.caret).toBe(3 + "@//2026-12-30-000001.png/".length + 1);
    expect(split(r.text, r.chips)).toEqual({ submit: r.text, invocations: [] });
  });

  it("does not add spaces at the edges or before existing spaces", () => {
    expect(insertRef("", 0, [], "2026-12-30-000001.png").text).toBe("@//2026-12-30-000001.png/");
    const spaced = insertRef("看 这里", 1, [], "2026-12-30-000001.md");
    expect(spaced.text).toBe("看 @//2026-12-30-000001.md/ 这里");
  });

  it("keeps a skill chip's invocation offsets after an attachment placeholder", () => {
    const first = insertRef("", 0, [], "2026-12-30-000001.png");
    const withSkill = `${first.text} /review 看下`;
    const chips = [...first.chips, { name: "review", kind: "skill" as const, at: first.text.length + 1 }];
    const out = split(withSkill, chips);
    expect(out.submit).toBe("@//2026-12-30-000001.png/ 看下");
    expect(out.invocations).toEqual([{ name: "review", kind: "skill", offset: "@//2026-12-30-000001.png/ ".length }]);
  });

  it("drops the chip when its token is edited by hand", () => {
    const r = insertRef("", 0, [], "2026-12-30-000001.png");
    const edited = reconcile(r.text, r.text.replace("000001", "000009"), r.chips, 5);
    expect(edited.chips).toEqual([]);
    expect(edited.text).not.toContain("@//");
  });
});
