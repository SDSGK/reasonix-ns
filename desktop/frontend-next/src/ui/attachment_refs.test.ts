import { describe, expect, it } from "vitest";
import {
  attachmentNameFromPath, attachmentRefLabel, attachmentRefNamesInText, attachmentRefPath, attachmentRefSource,
  attachmentRefToken, isAttachmentRefName, isImageAttachmentName, splitAttachmentRefs, stripAttachmentJoiners,
} from "./attachment_refs";
import { adoptAttachmentChips, insertRef, reconcile, split } from "./skillchips";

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
      "@//../secret/", "@//2026-12-30-000001.png", "@//.hidden/", "@//a b/", "mail@//2026-12-30-000001.png/",
      "@//2026-12-30-000001.png//",
    ]) {
      const parts = splitAttachmentRefs(line);
      expect(parts).toEqual([line]);
    }
  });

  it("recognises placeholders that touch prose or another placeholder", () => {
    // Typing directly after a chip ("@//name/123") must not unlink the file.
    expect(attachmentRefNamesInText("@//2026-12-30-000001.png/123")).toEqual(["2026-12-30-000001.png"]);
    expect(attachmentRefNamesInText("测试@//2026-12-30-000001.png/文件")).toEqual(["2026-12-30-000001.png"]);
    expect(splitAttachmentRefs("@//2026-12-30-000001.png/123")).toEqual([
      { kind: "ref", name: "2026-12-30-000001.png", token: "@//2026-12-30-000001.png/", at: 0 },
      "123",
    ]);
    // Two chips inserted back to back stay two references.
    const two = splitAttachmentRefs("@//2026-12-30-000001.png/@//2026-12-30-000002.md/");
    expect(two).toEqual([
      { kind: "ref", name: "2026-12-30-000001.png", token: "@//2026-12-30-000001.png/", at: 0 },
      { kind: "ref", name: "2026-12-30-000002.md", token: "@//2026-12-30-000002.md/", at: 25 },
    ]);
    expect(attachmentRefNamesInText("@//2026-12-30-000001.png/@//2026-12-30-000002.md/"))
      .toEqual(["2026-12-30-000001.png", "2026-12-30-000002.md"]);
  });
});

describe("attachment chips in the composer text", () => {
  it("joins filename hyphens so a placeholder never breaks across two lines", () => {
    const name = "2026-12-30-000001.png";
    const source = attachmentRefSource(name);
    // A word joiner sits after every hyphen: the browser has no break opportunity
    // left inside the token, so it wraps to the next line as one chip.
    expect(source).toBe("@//2026-\u206012-\u206030-\u2060000001.png/");
    expect(source).not.toMatch(/-[^\u2060]/);
    expect(stripAttachmentJoiners(source)).toBe("@//2026-12-30-000001.png/");
    expect(attachmentRefToken(name)).toBe("@//2026-12-30-000001.png/");
    // Parsing works on both the stored (joined) and historical (plain) token.
    for (const text of [source, attachmentRefToken(name)]) {
      expect(splitAttachmentRefs(text)).toEqual([
        { kind: "ref", name, token: "@//2026-12-30-000001.png/", at: 0 },
      ]);
      expect(attachmentRefNamesInText(`看 ${text} 和 ${text}`)).toEqual([name]);
    }
    // The joined token stays recognisable when prose touches it.
    expect(splitAttachmentRefs(`${source}123`)).toEqual([
      { kind: "ref", name, token: "@//2026-12-30-000001.png/", at: 0 },
      "123",
    ]);
  });

  it("inserts a token at the caret with separating spaces and keeps it on submit", () => {
    const r = insertRef("前文后文", 2, [], "2026-12-30-000001.png");
    expect(r.text).toBe(`前文 ${attachmentRefSource("2026-12-30-000001.png")} 后文`);
    expect(r.chips).toEqual([{ name: "2026-12-30-000001.png", kind: "attachment", at: 3 }]);
    expect(r.caret).toBe(3 + attachmentRefSource("2026-12-30-000001.png").length + 1);
    expect(split(r.text, r.chips)).toEqual({ submit: "前文 @//2026-12-30-000001.png/ 后文", invocations: [] });
  });

  it("does not add spaces at the edges or before existing spaces", () => {
    expect(insertRef("", 0, [], "2026-12-30-000001.png").text).toBe(attachmentRefSource("2026-12-30-000001.png"));
    const spaced = insertRef("看 这里", 1, [], "2026-12-30-000001.md");
    expect(spaced.text).toBe(`看 ${attachmentRefSource("2026-12-30-000001.md")} 这里`);
  });

  it("keeps a skill chip's invocation offsets after an attachment placeholder", () => {
    const first = insertRef("", 0, [], "2026-12-30-000001.png");
    const withSkill = `${first.text} /review 看下`;
    const chips = [...first.chips, { name: "review", kind: "skill" as const, at: first.text.length + 1 }];
    const out = split(withSkill, chips);
    expect(out.submit).toBe("@//2026-12-30-000001.png/ 看下");
    expect(out.invocations).toEqual([{ name: "review", kind: "skill", offset: "@//2026-12-30-000001.png/ ".length }]);
  });

  it("adopts a placeholder restored by undo or a draft back into a chip", () => {
    const a = insertRef("前文 ", 3, [], "2026-12-30-000001.png");
    const b = insertRef(`${a.text}后文`, a.caret, a.chips, "2026-12-30-000002.md");
    // Undo puts the whole text back with no chips left from the deleted draft.
    const back = adoptAttachmentChips(b.text, []);
    expect(back).toEqual([
      { name: "2026-12-30-000001.png", kind: "attachment", at: 3 },
      { name: "2026-12-30-000002.md", kind: "attachment", at: 3 + "@//2026-\u206012-\u206030-\u2060000001.png/ ".length },
    ]);
    // Existing chips are kept and never duplicated.
    expect(adoptAttachmentChips(b.text, b.chips)).toEqual(b.chips);
    // A plain token typed or pasted by hand stays prose so the chip layout
    // cannot drift from the characters actually stored in the box.
    expect(adoptAttachmentChips("看 @//2026-12-30-000001.png/", [])).toEqual([]);
  });

  it("drops the chip when its token is edited by hand", () => {
    const r = insertRef("", 0, [], "2026-12-30-000001.png");
    const edited = reconcile(r.text, r.text.replace("000001", "000009"), r.chips, 5);
    expect(edited.chips).toEqual([]);
    expect(edited.text).not.toContain("@//");
  });
});
