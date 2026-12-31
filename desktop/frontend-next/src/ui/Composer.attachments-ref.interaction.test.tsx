// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import type { AgentPort, SessionStatus } from "../port/port";
import { MockPort } from "../port/mock";
import { Composer } from "./Composer";
import { attachmentRefSource as src } from "./attachment_refs";
import { UserCard } from "./cards/UserCard";
import type { Item } from "../state/session";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const PNG = { path: ".reasonix/attachments/2026-12-30-000001.png", ref: "@.reasonix/attachments/2026-12-30-000001.png", image: true };
const MD = { path: ".reasonix/attachments/2026-12-30-000002.md", ref: "@.reasonix/attachments/2026-12-30-000002.md", image: false };

function draw(port = new MockPort(), submit = vi.fn(async (_line: string) => true)) {
  const view = render(<Composer port={port as AgentPort} status={{ modelRef: "deepseek/m", workspaceRoot: "/proj/a" } as SessionStatus}
    running={false} onSubmit={submit} onChanged={vi.fn()} onError={vi.fn()} />);
  const box = screen.getByRole("combobox", { name: "任务输入" }) as HTMLTextAreaElement;
  return { ...view, port, submit, box };
}

function pasteFile(box: HTMLTextAreaElement, name: string, type: string) {
  fireEvent.paste(box, { clipboardData: { files: [new File(["x"], name, { type })], getData: () => "" } });
}

describe("attachment placeholders in the composer", () => {
  it("inserts a clickable placeholder at the caret after an upload and sends its @// reference", async () => {
    const port = new MockPort();
    vi.spyOn(port, "attach").mockResolvedValue(PNG);
    const { box, submit, container } = draw(port);
    fireEvent.change(box, { target: { value: "前文后文", selectionStart: 2, selectionEnd: 2 } });

    pasteFile(box, "shot.png", "image/png");
    await waitFor(() => expect(box.value).toBe(`前文 ${src("2026-12-30-000001.png")} 后文`));

    // The inline chip is paired with a card kept above the box as a second handle.
    expect(container.querySelector(".shots")).not.toBeNull();
    expect(container.querySelector(".shots .shot")!.textContent).toContain("2026-12-30-000001.png");
    const face = document.querySelector<HTMLButtonElement>(".refchip-face")!;
    expect(face.textContent).toBe(".2026-12-30-000001.png");
    expect(face.getAttribute("title")).toBe("@//2026-12-30-000001.png/");
    expect(container.querySelector(".refchip")?.getAttribute("data-kind")).toBe("attachment");

    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith("前文 @//2026-12-30-000001.png/ 后文"));
  });

  it("keeps the card above the box as a second handle that opens the same preview", async () => {
    const port = new MockPort();
    vi.spyOn(port, "attach").mockResolvedValue(PNG);
    const imageUrl = vi.spyOn(port, "workspaceImageURL").mockImplementation((path) => `/img?${encodeURIComponent(path)}`);
    const { box, container } = draw(port);
    pasteFile(box, "shot.png", "image/png");
    await waitFor(() => expect(box.value).toBe(src("2026-12-30-000001.png")));
    const card = container.querySelector<HTMLElement>(".shots .shot")!;
    expect(card.textContent).toContain("2026-12-30-000001.png");
    await userEvent.setup().click(card.querySelector<HTMLButtonElement>('[data-action="composer.attachment.open"]')!);
    expect(screen.getByRole("dialog", { name: "2026-12-30-000001.png" })).toBeTruthy();
    expect(imageUrl).toHaveBeenCalledWith(PNG.path);
  });

  it("opens a pasted text attachment for editing from its card above the box", async () => {
    const port = new MockPort();
    vi.spyOn(port, "attach").mockResolvedValue(MD);
    const read = vi.spyOn(port, "workspaceFile").mockResolvedValue({ path: MD.path, content: "贴进来的说明", revision: "r1" });
    const write = vi.spyOn(port, "saveWorkspaceFile").mockImplementation(async (file) => ({ ...file, revision: "r2" }));
    const { box, container } = draw(port);
    pasteFile(box, "notes.txt", "text/plain");
    await waitFor(() => expect(box.value).toBe(src("2026-12-30-000002.md")));
    const card = container.querySelector<HTMLElement>(".shots .shot")!;
    expect(card.textContent).toContain("2026-12-30-000002.md");
    await userEvent.setup().click(card.querySelector<HTMLButtonElement>('[data-action="composer.attachment.open"]')!);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "编辑附件文本" })).toBeTruthy());
    expect(read).toHaveBeenCalledWith(MD.path);
    const editor = screen.getByRole("textbox", { name: "编辑附件文本" }) as HTMLTextAreaElement;
    expect(editor.value).toBe("贴进来的说明");
    fireEvent.change(editor, { target: { value: "改好了" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(write).toHaveBeenCalledWith({ path: MD.path, content: "改好了", revision: "r1" }));
  });

  it("keeps the card above the box while the user types around the placeholder", async () => {
    const port = new MockPort();
    vi.spyOn(port, "attach").mockResolvedValue(PNG);
    const { box } = draw(port);
    pasteFile(box, "a.png", "image/png");
    await waitFor(() => expect(box.value).toBe(src("2026-12-30-000001.png")));
    expect(document.querySelectorAll(".shots .shot")).toHaveLength(1);
    // Typing before the chip, then after it, must not drop the card or the chip.
    fireEvent.change(box, { target: { value: `测试 ${src("2026-12-30-000001.png")}`, selectionStart: 3, selectionEnd: 3 } });
    await waitFor(() => expect(box.value).toBe(`测试 ${src("2026-12-30-000001.png")}`));
    expect(document.querySelectorAll(".shots .shot")).toHaveLength(1);
    expect(document.querySelector(".shots .shot")!.textContent).toContain("2026-12-30-000001.png");
    expect(document.querySelector(".refchip-face")!.textContent).toBe(".2026-12-30-000001.png");

    const after = `测试 ${src("2026-12-30-000001.png")} 文件`;
    fireEvent.change(box, { target: { value: after, selectionStart: after.length, selectionEnd: after.length } });
    await waitFor(() => expect(box.value).toBe(after));
    expect(document.querySelectorAll(".shots .shot")).toHaveLength(1);
    expect(document.querySelector(".refchip-face")!.textContent).toBe(".2026-12-30-000001.png");

    // Typing directly against the token, with no separating space, keeps it linked.
    const tight = `测试 ${src("2026-12-30-000001.png")}文件123`;
    fireEvent.change(box, { target: { value: tight, selectionStart: tight.length, selectionEnd: tight.length } });
    await waitFor(() => expect(box.value).toBe(tight));
    expect(document.querySelectorAll(".shots .shot")).toHaveLength(1);
    expect(document.querySelector(".shots .shot")!.textContent).toContain("2026-12-30-000001.png");
  });

  it("keeps the card and the inline chip in step when either one is removed", async () => {
    const port = new MockPort();
    vi.spyOn(port, "attach").mockResolvedValue(PNG);
    const { box } = draw(port);
    pasteFile(box, "a.png", "image/png");
    await waitFor(() => expect(box.value).toBe(src("2026-12-30-000001.png")));
    expect(document.querySelector(".shots .shot")).not.toBeNull();
    // Removing the card takes the inline placeholder out of the text too.
    fireEvent.click(document.querySelector<HTMLButtonElement>(".shots .shot .x")!);
    await waitFor(() => expect(box.value.trim()).toBe(""));
    expect(document.querySelector(".refchip")).toBeNull();
    expect(document.querySelector(".shots")).toBeNull();

    // Deleting the placeholder in the text drops its card above the box.
    pasteFile(box, "b.png", "image/png");
    await waitFor(() => expect(box.value).toBe(src("2026-12-30-000001.png")));
    expect(document.querySelector(".shots .shot")).not.toBeNull();
    fireEvent.change(box, { target: { value: "看 ", selectionStart: 2, selectionEnd: 2 } });
    await waitFor(() => expect(document.querySelector(".shots")).toBeNull());
  });

  it("keeps the first attachment when the second paste lands with the caret inside its chip", async () => {
    const port = new MockPort();
    let n = 0;
    vi.spyOn(port, "attach").mockImplementation(async () => (++n === 1 ? PNG : MD));
    const { box } = draw(port);
    pasteFile(box, "a.png", "image/png");
    await waitFor(() => expect(box.value).toBe(src("2026-12-30-000001.png")));
    expect(document.querySelectorAll(".shots .shot")).toHaveLength(1);

    // The caret sits inside the first chip when the next file paste starts.
    box.setSelectionRange(3, 3);
    pasteFile(box, "notes.txt", "text/plain");
    await waitFor(() => expect(box.value).toContain(src("2026-12-30-000002.md")));
    expect(box.value).toContain(src("2026-12-30-000001.png"));
    const faces = [...document.querySelectorAll<HTMLButtonElement>(".refchip-face")];
    expect(faces.map((f) => f.textContent)).toEqual([".2026-12-30-000001.png", ".2026-12-30-000002.md"]);
    const cards = [...document.querySelectorAll<HTMLElement>(".shots .shot")];
    expect(cards.map((c) => c.querySelector(".nm")?.textContent)).toEqual(["2026-12-30-000001.png", "2026-12-30-000002.md"]);
  });

  it("turns placeholders back into chips when undo restores deleted text", async () => {
    const port = new MockPort();
    vi.spyOn(port, "attach").mockResolvedValue(PNG);
    const { box, submit } = draw(port);
    pasteFile(box, "a.png", "image/png");
    await waitFor(() => expect(box.value).toBe(src("2026-12-30-000001.png")));
    // Select all and delete: text and chips both go away.
    fireEvent.change(box, { target: { value: "", selectionStart: 0, selectionEnd: 0 } });
    await waitFor(() => expect(document.querySelector(".refchip")).toBeNull());
    // Undo puts the old text back as the browser would.
    const restored = src("2026-12-30-000001.png");
    fireEvent.change(box, { target: { value: restored, selectionStart: restored.length, selectionEnd: restored.length } });
    await waitFor(() => expect(document.querySelector(".refchip-face")?.textContent).toBe(".2026-12-30-000001.png"));
    expect(box.value).toBe(restored);
    // The card above the box comes back with the chip, as the second handle.
    await waitFor(() => expect(document.querySelectorAll(".shots .shot")).toHaveLength(1));
    expect(document.querySelector(".shots .shot")!.textContent).toContain("2026-12-30-000001.png");
    expect(document.querySelector('.shots .shot [data-action="composer.attachment.open"]')).not.toBeNull();
    // Typing after the restored token keeps it linked, and sending strips the
    // layout joiners again.
    const more = `${restored} 补充说明`;
    fireEvent.change(box, { target: { value: more, selectionStart: more.length, selectionEnd: more.length } });
    await waitFor(() => expect(document.querySelector(".refchip-face")).not.toBeNull());
    expect(document.querySelectorAll(".shots .shot")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith("@//2026-12-30-000001.png/ 补充说明"));
  });

  it("draws the attachment chips inside the expanded editor and pastes into its caret", async () => {
    const port = new MockPort();
    let n = 0;
    vi.spyOn(port, "attach").mockImplementation(async () => (++n === 1 ? PNG : MD));
    const imageUrl = vi.spyOn(port, "workspaceImageURL").mockImplementation((path) => `/img?${encodeURIComponent(path)}`);
    const { box, container } = draw(port);
    Object.defineProperty(box, "clientHeight", { configurable: true, value: 220 });
    Object.defineProperty(box, "scrollHeight", { configurable: true, value: 600 });
    pasteFile(box, "a.png", "image/png");
    await waitFor(() => expect(box.value).toBe(src("2026-12-30-000001.png")));
    const toggle = await waitFor(() => {
      const el = container.querySelector<HTMLButtonElement>('[data-action="composer.expand"]');
      expect(el).not.toBeNull();
      return el!;
    });
    await userEvent.setup().click(toggle);
    const dialog = await screen.findByRole("dialog");
    const field = dialog.querySelector<HTMLElement>(".composer-expand-field")!;
    const area = field.querySelector("textarea") as HTMLTextAreaElement;
    expect(area.value).toBe(src("2026-12-30-000001.png"));
    expect(area.getAttribute("data-chips")).toBe("");
    expect(field.querySelector(".chipmirror .refchip-face")!.textContent).toBe(".2026-12-30-000001.png");

    // Typing in the expanded box around the placeholder keeps its chip drawn.
    const edited = `前面 ${area.value} 后面`;
    fireEvent.change(area, { target: { value: edited, selectionStart: 3, selectionEnd: 3 } });
    await waitFor(() => expect(box.value).toBe(edited));
    expect(field.querySelector(".chipmirror .refchip-face")).not.toBeNull();

    // Pasting a file here attaches it at the expanded caret, not the main box caret.
    area.setSelectionRange(area.value.length, area.value.length);
    pasteFile(area, "notes.txt", "text/plain");
    await waitFor(() => expect(box.value).toContain(src("2026-12-30-000002.md")));
    await waitFor(() => expect(field.querySelectorAll(".chipmirror .refchip-face")).toHaveLength(2));

    // The chip's click opens the preview above the expanded dialog layer.
    await userEvent.setup().click(field.querySelector<HTMLButtonElement>(".chipmirror .refchip-face")!);
    expect(screen.getByRole("dialog", { name: "2026-12-30-000001.png" })).toBeTruthy();
    expect(imageUrl).toHaveBeenCalledWith(PNG.path);
  });

  it("opens an image preview when the placeholder is clicked", async () => {
    const port = new MockPort();
    vi.spyOn(port, "attach").mockResolvedValue(PNG);
    const imageUrl = vi.spyOn(port, "workspaceImageURL").mockImplementation((path) => `/img?${encodeURIComponent(path)}`);
    const { box } = draw(port);
    pasteFile(box, "shot.png", "image/png");
    await waitFor(() => expect(box.value).toBe(src("2026-12-30-000001.png")));
    expect(screen.queryByRole("dialog")).toBeNull();

    const user = userEvent.setup();
    await user.click(document.querySelector<HTMLButtonElement>(".refchip-face")!);
    expect(screen.getByRole("dialog", { name: "2026-12-30-000001.png" })).toBeTruthy();
    expect(imageUrl).toHaveBeenCalledWith(PNG.path);
    expect(screen.getByRole("img", { name: "2026-12-30-000001.png" }).getAttribute("src")).toBe(`/img?${encodeURIComponent(PNG.path)}`);
    // Clicking the placeholder never writes its token as ordinary text.
    expect(box.value).toBe(src("2026-12-30-000001.png"));

    await user.click(screen.getByRole("button", { name: "关闭图片预览" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("turns a saved long paste into an editable markdown placeholder", async () => {
    const port = new MockPort();
    const body = Array.from({ length: 120 }, (_, i) => `log line ${i}`).join("\n");
    vi.spyOn(port, "keepText").mockResolvedValue({ path: MD.path, pointer: "ignored" });
    const read = vi.spyOn(port, "workspaceFile").mockResolvedValue({ path: MD.path, content: body, revision: "r1" });
    const write = vi.spyOn(port, "saveWorkspaceFile").mockImplementation(async (file) => ({ ...file, revision: "r2" }));
    const { box } = draw(port);
    fireEvent.paste(box, { clipboardData: { files: [], getData: () => body } });
    fireEvent.click(screen.getByRole("button", { name: "存为文件" }));
    await waitFor(() => expect(box.value).toBe(src("2026-12-30-000002.md")));

    const face = document.querySelector<HTMLButtonElement>(".refchip-face")!;
    expect(face.textContent).toBe(".2026-12-30-000002.md");

    const user = userEvent.setup();
    await user.click(face);
    await waitFor(() => expect(screen.getByRole("textbox", { name: "编辑附件文本" })).toBeTruthy());
    expect(read).toHaveBeenCalledWith(MD.path);
    const editor = screen.getByRole("textbox", { name: "编辑附件文本" }) as HTMLTextAreaElement;
    expect(editor.value).toBe(body);

    fireEvent.change(editor, { target: { value: "改过的内容" } });
    await user.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(write).toHaveBeenCalledWith({ path: MD.path, content: "改过的内容", revision: "r1" }));
    expect(screen.getByRole("dialog").textContent).toContain("已保存");
  });

  it("keeps several placeholders in one message", async () => {
    const port = new MockPort();
    vi.spyOn(port, "attach").mockImplementation(async (_blob?: Blob, name?: string) => (name === "shot.png" ? PNG : MD));
    const { box, submit } = draw(port);
    fireEvent.change(box, { target: { value: "看这两个", selectionStart: 4, selectionEnd: 4 } });
    pasteFile(box, "shot.png", "image/png");
    await waitFor(() => expect(box.value).toContain(src("2026-12-30-000001.png")));
    pasteFile(box, "notes.txt", "text/plain");
    await waitFor(() => expect(box.value).toContain(src("2026-12-30-000002.md")));

    const faces = [...document.querySelectorAll<HTMLButtonElement>(".refchip-face")];
    expect(faces.map((f) => f.textContent)).toEqual([".2026-12-30-000001.png", ".2026-12-30-000002.md"]);
    expect(document.querySelectorAll(".shots .shot")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    const sent = String((submit.mock.calls[0] as unknown[])[0]);
    expect(sent).toContain("看这两个");
    expect(sent).toContain("@//2026-12-30-000001.png/");
    expect(sent).toContain("@//2026-12-30-000002.md/");
  });
});

describe("attachment placeholders in history", () => {
  it("renders stored placeholders as chips and leaves malformed ones as prose", async () => {
    const port = new MockPort();
    const text = "看 @//2026-12-30-000001.png/ 和 @//2026-12-30-000002.md/ 还有 @//bad name/";
    const item = { t: "user", id: "u1", text } as Extract<Item, { t: "user" }>;
    render(<UserCard item={item} port={port} />);
    const chips = [...document.querySelectorAll<HTMLButtonElement>(".attref-chip")];
    expect(chips.map((c) => c.textContent)).toEqual([".2026-12-30-000001.png", ".2026-12-30-000002.md"]);
    expect(chips[0].getAttribute("title")).toBe("@//2026-12-30-000001.png/");
    expect(screen.getByText(/还有 @\/\/bad name\//)).toBeTruthy();
  });

  it("opens the preview of a historical text placeholder for reading and editing", async () => {
    const port = new MockPort();
    const read = vi.spyOn(port, "workspaceFile").mockResolvedValue({ path: MD.path, content: "之前的记录", revision: "r1" });
    const item = { t: "user", id: "u2", text: "看 @//2026-12-30-000002.md/" } as Extract<Item, { t: "user" }>;
    render(<UserCard item={item} port={port} />);
    const user = userEvent.setup();
    await user.click(document.querySelector<HTMLButtonElement>(".attref-chip")!);
    await waitFor(() => expect((screen.getByRole("textbox", { name: "编辑附件文本" }) as HTMLTextAreaElement).value).toBe("之前的记录"));
    expect(read).toHaveBeenCalledWith(MD.path);
  });

  it("shows attachment chips in the message rewrite box and resends a clean reference", async () => {
    const port = new MockPort();
    const imageUrl = vi.spyOn(port, "workspaceImageURL").mockReturnValue("/img/history.png");
    const resend = vi.fn(async () => {});
    render(<UserCard item={{ t: "user", id: "u1", text: "看 @//2026-12-30-000001.png/ 这张图" } as Extract<Item, { t: "user" }>}
      port={port} cp={{ turn: 1, prompt: "", files: 0 }} onResend={resend} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "改写" }));
    const edit = screen.getByRole("textbox", { name: "改写这条消息" }) as HTMLTextAreaElement;
    expect(edit.getAttribute("data-chips")).toBe("");
    const face = document.querySelector<HTMLButtonElement>(".reask .refchip-face")!;
    expect(face.textContent).toBe(".2026-12-30-000001.png");
    await user.click(face);
    expect(screen.getByRole("dialog", { name: "2026-12-30-000001.png" })).toBeTruthy();
    expect(imageUrl).toHaveBeenCalledWith(PNG.path);
    await user.click(screen.getByRole("button", { name: "关闭图片预览" }));
    const revised = `${edit.value} 谢谢`;
    fireEvent.change(edit, { target: { value: revised, selectionStart: revised.length, selectionEnd: revised.length } });
    await waitFor(() => expect(document.querySelector(".reask .refchip-face")).not.toBeNull());
    await user.click(screen.getByRole("button", { name: "改完重发" }));
    await waitFor(() => expect(resend).toHaveBeenCalledWith(1, "看 @//2026-12-30-000001.png/ 这张图 谢谢"));
  });

  it("opens the image preview of a historical image placeholder", async () => {
    const port = new MockPort();
    vi.spyOn(port, "workspaceImageURL").mockReturnValue("/img/history.png");
    const item = { t: "user", id: "u3", text: "@//2026-12-30-000001.png/" } as Extract<Item, { t: "user" }>;
    render(<UserCard item={item} port={port} />);
    const user = userEvent.setup();
    await user.click(document.querySelector<HTMLButtonElement>(".attref-chip")!);
    expect(screen.getByRole("dialog", { name: "2026-12-30-000001.png" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "2026-12-30-000001.png" }).getAttribute("src")).toBe("/img/history.png");
  });
});
