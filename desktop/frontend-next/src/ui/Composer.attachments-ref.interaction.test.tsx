// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import type { AgentPort, SessionStatus } from "../port/port";
import { MockPort } from "../port/mock";
import { Composer } from "./Composer";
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
    await waitFor(() => expect(box.value).toBe("前文 @//2026-12-30-000001.png/ 后文"));

    // The image chip moved into the text; no attachment card is left above the box.
    expect(container.querySelector(".shots")).toBeNull();
    const face = document.querySelector<HTMLButtonElement>(".refchip-face")!;
    expect(face.textContent).toBe(".2026-12-30-000001.png");
    expect(face.getAttribute("title")).toBe("@//2026-12-30-000001.png/");
    expect(container.querySelector(".refchip")?.getAttribute("data-kind")).toBe("attachment");

    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith("前文 @//2026-12-30-000001.png/ 后文"));
  });

  it("opens an image preview when the placeholder is clicked", async () => {
    const port = new MockPort();
    vi.spyOn(port, "attach").mockResolvedValue(PNG);
    const imageUrl = vi.spyOn(port, "workspaceImageURL").mockImplementation((path) => `/img?${encodeURIComponent(path)}`);
    const { box } = draw(port);
    pasteFile(box, "shot.png", "image/png");
    await waitFor(() => expect(box.value).toBe("@//2026-12-30-000001.png/"));
    expect(screen.queryByRole("dialog")).toBeNull();

    const user = userEvent.setup();
    await user.click(document.querySelector<HTMLButtonElement>(".refchip-face")!);
    expect(screen.getByRole("dialog", { name: "2026-12-30-000001.png" })).toBeTruthy();
    expect(imageUrl).toHaveBeenCalledWith(PNG.path);
    expect(screen.getByRole("img", { name: "2026-12-30-000001.png" }).getAttribute("src")).toBe(`/img?${encodeURIComponent(PNG.path)}`);
    // Clicking the placeholder never writes its token as ordinary text.
    expect(box.value).toBe("@//2026-12-30-000001.png/");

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
    await waitFor(() => expect(box.value).toBe("@//2026-12-30-000002.md/"));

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
    await waitFor(() => expect(box.value).toContain("@//2026-12-30-000001.png/"));
    pasteFile(box, "notes.txt", "text/plain");
    await waitFor(() => expect(box.value).toContain("@//2026-12-30-000002.md/"));

    const faces = [...document.querySelectorAll<HTMLButtonElement>(".refchip-face")];
    expect(faces.map((f) => f.textContent)).toEqual([".2026-12-30-000001.png", ".2026-12-30-000002.md"]);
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
    const text = "看 @//2026-12-30-000001.png/ 和 @//2026-12-30-000002.md/ 还有 @//bad/name/";
    const item = { t: "user", id: "u1", text } as Extract<Item, { t: "user" }>;
    render(<UserCard item={item} port={port} />);
    const chips = [...document.querySelectorAll<HTMLButtonElement>(".attref-chip")];
    expect(chips.map((c) => c.textContent)).toEqual([".2026-12-30-000001.png", ".2026-12-30-000002.md"]);
    expect(chips[0].getAttribute("title")).toBe("@//2026-12-30-000001.png/");
    expect(screen.getByText(/还有 @\/\/bad\/name\//)).toBeTruthy();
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
