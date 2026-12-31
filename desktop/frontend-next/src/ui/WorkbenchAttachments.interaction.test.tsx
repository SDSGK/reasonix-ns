// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import "./testkit";
import { MockPort } from "../port/mock";
import type { AttachmentFile } from "../port/attachment";
import { WorkbenchAttachments } from "./WorkbenchAttachments";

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
});

it("reads a text attachment and closes the preview again", async () => {
  const { port, user } = draw([note]);
  const read = vi.spyOn(port, "workspaceFile").mockResolvedValue({ path: note.path, content: "粘贴的说明", revision: "r1" });
  await waitFor(() => expect(screen.getByText(note.name)).toBeTruthy());

  await user.click(document.querySelector<HTMLButtonElement>('[data-target=".reasonix/attachments/2026-12-30-000002.md"]')!);
  await waitFor(() => expect(screen.getByText("粘贴的说明")).toBeTruthy());
  expect(read).toHaveBeenCalledWith(note.path, "/proj/a");

  await user.click(document.querySelector<HTMLButtonElement>('[data-action="workbench.attachments.close-preview"]')!);
  expect(screen.queryByText("粘贴的说明")).toBeNull();
});

it("surfaces a failed listing as an alert", async () => {
  draw(new Error("目录读不到"));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("目录读不到"));
});
