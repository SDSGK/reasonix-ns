// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import "./testkit";
import { MockPort } from "../port/mock";
import type { AttachmentFile } from "../port/attachment";
import { WorkbenchAttachments } from "./WorkbenchAttachments";
import { ATTACHMENT_TYPE } from "./filedrag";

const png: AttachmentFile = {
  name: "2026-12-30-000001.png", path: ".reasonix/attachments/2026-12-30-000001.png",
  size: 2048, mtime: 1798675200, image: true,
};
const note: AttachmentFile = {
  name: "2026-12-30-000002.md", path: ".reasonix/attachments/2026-12-30-000002.md",
  size: 12, mtime: 1798675260, image: false,
};

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function draw(files: AttachmentFile[] | Error, root = "/proj/a") {
  const port = new MockPort();
  const list = files instanceof Error
    ? vi.spyOn(port, "attachmentFiles").mockRejectedValue(files)
    : vi.spyOn(port, "attachmentFiles").mockResolvedValue(files);
  const user = userEvent.setup();
  const view = render(<WorkbenchAttachments root={root} port={port} />);
  return { ...view, user, port, list };
}

it("shows an empty state when nothing has been pasted yet", async () => {
  const { list } = draw([]);
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("还没有粘贴的文件"));
  expect(list).toHaveBeenCalledWith("/proj/a");
  expect(document.querySelector('[data-surface="attachments-library"]')).toBeTruthy();
});

it("lists pasted files with size and previews an image through the image endpoint", async () => {
  const { port, user } = draw([png, note]);
  const url = vi.spyOn(port, "workspaceImageURL").mockReturnValue("/img/2026-12-30-000001.png");
  await waitFor(() => expect(screen.getByText(png.name)).toBeTruthy());
  expect(screen.getByText("2 KB")).toBeTruthy();
  expect(screen.getAllByRole("listitem")).toHaveLength(2);

  await user.click(document.querySelector<HTMLButtonElement>('[data-target=".reasonix/attachments/2026-12-30-000001.png"]')!);
  const image = screen.getByRole("img", { name: png.name }) as HTMLImageElement;
  expect(image.getAttribute("src")).toBe("/img/2026-12-30-000001.png");
  expect(url).toHaveBeenCalledWith(png.path, "/proj/a");
  // The preview opens right under the clicked row, not below the whole list.
  const items = [...document.querySelectorAll<HTMLLIElement>(".attachments-library-list .attachments-library-preview-item")];
  expect(items).toHaveLength(1);
  expect(items[0].previousElementSibling!.querySelector(`[data-target="${png.path}"]`)).not.toBeNull();
  expect(items[0].nextElementSibling!.textContent).toContain(note.name);
});

it("opens the preview under whichever row was clicked, even the last one", async () => {
  const { port, user } = draw([png, note]);
  const read = vi.spyOn(port, "workspaceFile").mockResolvedValue({ path: note.path, content: "末尾的说明", revision: "r1" });
  await waitFor(() => expect(screen.getByText(note.name)).toBeTruthy());
  await user.click(document.querySelector<HTMLButtonElement>(`[data-target="${note.path}"]`)!);
  await waitFor(() => expect(screen.getByText("末尾的说明")).toBeTruthy());
  expect(read).toHaveBeenCalledWith(note.path, "/proj/a");
  const list = document.querySelector(".attachments-library-list")!;
  const children = [...list.children];
  const noteIndex = children.findIndex((el) => el.querySelector(`[data-target="${note.path}"]`));
  expect(children[noteIndex + 1].classList.contains("attachments-library-preview-item")).toBe(true);
  expect(children[noteIndex + 1].textContent).toContain(note.name);
  expect(children).toHaveLength(3);
});

it("reads a text attachment and closes the preview again", async () => {
  const { port, user } = draw([note]);
  const read = vi.spyOn(port, "workspaceFile").mockResolvedValue({ path: note.path, content: "粘贴的说明", revision: "r1" });
  await waitFor(() => expect(screen.getByText(note.name)).toBeTruthy());

  await user.click(document.querySelector<HTMLButtonElement>('[data-target=".reasonix/attachments/2026-12-30-000002.md"]')!);
  await waitFor(() => expect(screen.getByText("粘贴的说明")).toBeTruthy());
  expect(read).toHaveBeenCalledWith(note.path, "/proj/a");

  await user.click(document.querySelector<HTMLButtonElement>('[data-action="workbench.attachments.close-preview"]')!);
  // The panel plays its collapse before unmounting.
  expect(document.querySelector(".attachments-library-preview-item")!.getAttribute("data-open")).toBe("false");
  await waitFor(() => expect(screen.queryByText("粘贴的说明")).toBeNull());
});

it("collapses the preview when the same file name is clicked again", async () => {
  const { port, user } = draw([png, note]);
  vi.spyOn(port, "workspaceFile").mockResolvedValue({ path: note.path, content: "再说一遍", revision: "r1" });
  await waitFor(() => expect(screen.getByText(note.name)).toBeTruthy());
  const row = document.querySelector<HTMLButtonElement>(`[data-target="${note.path}"]`)!;
  await user.click(row);
  await waitFor(() => expect(screen.getByText("再说一遍")).toBeTruthy());
  expect(row.getAttribute("aria-pressed")).toBe("true");
  // A second click on the same name folds the detail away...
  await user.click(row);
  expect(document.querySelector(".attachments-library-preview-item")!.getAttribute("data-open")).toBe("false");
  await waitFor(() => expect(document.querySelector(".attachments-library-preview-item")).toBeNull());
  expect(row.getAttribute("aria-pressed")).toBe("false");
  // ...and a third one opens it again.
  await user.click(row);
  await waitFor(() => expect(document.querySelector(".attachments-library-preview-item")!.getAttribute("data-open")).toBe("true"));
  expect(screen.getByText("再说一遍")).toBeTruthy();
});

it("animates the detail panel open and collapse and honours reduced motion", () => {
  const css = import.meta.glob("../styles/attachments-library.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const sheet = css["../styles/attachments-library.css"];
  expect(sheet).toMatch(/grid-template-rows var\(--t-card\)/);
  expect(sheet).toMatch(/@keyframes attachments-preview-open/);
  expect(sheet).toMatch(/prefers-reduced-motion: reduce[\s\S]*?\.attachments-library-preview-item \{[^}]*animation: none; transition: none/);
});

it("asks once before deleting a stored file and removes it after confirmation", async () => {
  const { port, user } = draw([png, note]);
  const remove = vi.spyOn(port, "deleteAttachmentFile").mockResolvedValue();
  await waitFor(() => expect(screen.getByText(png.name)).toBeTruthy());
  const del = () => document.querySelector<HTMLButtonElement>(`[data-action="workbench.attachments.delete"][data-target="${png.path}"]`)!;
  await user.click(del());
  expect(remove).not.toHaveBeenCalled();
  expect(del().getAttribute("data-confirm")).toBe("true");
  expect(del().textContent).toBe("确认删除");
  await user.click(del());
  await waitFor(() => expect(remove).toHaveBeenCalledWith(png.name, "/proj/a"));
  await waitFor(() => expect(screen.queryByText(png.name)).toBeNull());
  expect(screen.getByText(note.name)).toBeTruthy();
  expect(document.querySelector(`[data-target="${png.path}"]`)).toBeNull();
});

it("cancels a pending delete when the pointer leaves the row", async () => {
  const { port, user } = draw([png, note]);
  const remove = vi.spyOn(port, "deleteAttachmentFile").mockResolvedValue();
  await waitFor(() => expect(screen.getByText(png.name)).toBeTruthy());
  const del = () => document.querySelector<HTMLButtonElement>(`[data-action="workbench.attachments.delete"][data-target="${png.path}"]`)!;
  await user.click(del());
  expect(del().getAttribute("data-confirm")).toBe("true");
  fireEvent.mouseLeave(del().closest("li")!);
  expect(del().getAttribute("data-confirm")).toBeNull();
  expect(del().querySelector("svg")).not.toBeNull();
  expect(remove).not.toHaveBeenCalled();
});

it("closes an open preview when the file it shows is deleted", async () => {
  const { port, user } = draw([png, note]);
  vi.spyOn(port, "workspaceImageURL").mockReturnValue("/img/2026-12-30-000001.png");
  const remove = vi.spyOn(port, "deleteAttachmentFile").mockResolvedValue();
  await waitFor(() => expect(screen.getByText(png.name)).toBeTruthy());
  await user.click(document.querySelector<HTMLButtonElement>(`[data-target="${png.path}"].attachments-library-row`)!);
  expect(document.querySelector(".attachments-library-preview-item")).not.toBeNull();
  const del = () => document.querySelector<HTMLButtonElement>(`[data-action="workbench.attachments.delete"][data-target="${png.path}"]`)!;
  await user.click(del());
  await user.click(del());
  await waitFor(() => expect(remove).toHaveBeenCalledWith(png.name, "/proj/a"));
  await waitFor(() => expect(document.querySelector(".attachments-library-preview-item")).toBeNull());
});

it("shows an alert when the host refuses the deletion", async () => {
  const { port, user } = draw([png, note]);
  vi.spyOn(port, "deleteAttachmentFile").mockRejectedValue(new Error("没有权限"));
  await waitFor(() => expect(screen.getByText(png.name)).toBeTruthy());
  const del = () => document.querySelector<HTMLButtonElement>(`[data-action="workbench.attachments.delete"][data-target="${png.path}"]`)!;
  await user.click(del());
  await user.click(del());
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("没有权限"));
  expect(screen.getByText(png.name)).toBeTruthy();
});

it("surfaces a failed listing as an alert", async () => {
  draw(new Error("目录读不到"));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("目录读不到"));
});

it("makes every listed pasted file draggable into a conversation as a reference", async () => {
  draw([png, note]);
  await waitFor(() => expect(screen.getByText(png.name)).toBeTruthy());
  const rows = [...document.querySelectorAll<HTMLLIElement>(".attachments-library-list li")];
  expect(rows).toHaveLength(2);
  expect(rows.every((li) => li.draggable)).toBe(true);
  expect(rows[0].getAttribute("title")).toBe("拖到对话中引用（不复制文件）");
  const data = new Map<string, string>();
  const dataTransfer = {
    effectAllowed: "", dropEffect: "",
    setData: (kind: string, value: string) => data.set(kind, value),
    getData: (kind: string) => data.get(kind) ?? "",
  };
  fireEvent.dragStart(rows[0], { dataTransfer });
  expect(data.get(ATTACHMENT_TYPE)).toBe(png.name);
  expect(data.get("text/plain")).toBe(`@//${png.name}/`);
  expect(dataTransfer.effectAllowed).toBe("copy");
  fireEvent.dragStart(rows[1], { dataTransfer: { setData: (k: string, v: string) => data.set(k, v), effectAllowed: "" } });
  expect(data.get(ATTACHMENT_TYPE)).toBe(note.name);
});
