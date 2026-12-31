// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import "./testkit";
import { MockPort } from "../port/mock";
import { Composer } from "./Composer";
import { install } from "./filedrop";
import { ATTACHMENT_TYPE } from "./filedrag";
import { attachmentRefSource } from "./attachment_refs";

beforeAll(install);
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const PNG = "2026-12-31-000001.png";
const MD = "2026-12-31-000002.md";

function transfer(...names: string[]) {
  const data = new Map<string, string>([[ATTACHMENT_TYPE, names.join("\n")], ["text/plain", names.map((n) => `@//${n}/`).join("\n")]]);
  return {
    files: [], items: [], effectAllowed: "copy", dropEffect: "none",
    get types() { return [...data.keys()]; },
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? "",
  };
}

function draw(port = new MockPort()) {
  render(<section className="pane">
    <div data-testid="transcript">earlier answers</div>
    <Composer port={port} status={{ modelRef: "deepseek/m", workspaceRoot: "/proj/a" } as never} running={false}
      onSubmit={vi.fn(async () => true)} onChanged={vi.fn()} onError={vi.fn()} />
  </section>);
  return { port, box: screen.getByRole("combobox", { name: "任务输入" }) as HTMLTextAreaElement };
}

it("drops a pasted file dragged from the manager as a reference, without uploading a copy", async () => {
  const port = new MockPort();
  const attach = vi.spyOn(port, "attach");
  const { box } = draw(port);
  const transcript = screen.getByTestId("transcript");
  const dataTransfer = transfer(PNG);
  fireEvent.dragOver(transcript, { dataTransfer });
  expect(screen.getByText("松手 → 引用 1 个文件")).toBeTruthy();
  fireEvent.drop(transcript, { dataTransfer });
  await waitFor(() => expect(box.value).toBe(attachmentRefSource(PNG)));
  expect(document.querySelector(".refchip-face")!.textContent).toBe(`.${PNG}`);
  expect(document.querySelector(".shots .shot")!.textContent).toContain(PNG);
  expect(attach).not.toHaveBeenCalled();
  // A second drop references it again inline but reuses the one card above the box.
  fireEvent.drop(transcript, { dataTransfer: transfer(PNG) });
  await waitFor(() => expect(box.value).toBe(`${attachmentRefSource(PNG)} ${attachmentRefSource(PNG)}`));
  expect(document.querySelectorAll(".shots .shot")).toHaveLength(1);
  expect(attach).not.toHaveBeenCalled();
});

it("lets a dragged pasted text open in the editor from its card and send its reference", async () => {
  const port = new MockPort();
  const attach = vi.spyOn(port, "attach");
  const read = vi.spyOn(port, "workspaceFile").mockResolvedValue({ path: `.reasonix/attachments/${MD}`, content: "之前的记录", revision: "r1" });
  const submit = vi.fn(async () => true);
  render(<section className="pane">
    <Composer port={port} status={{ modelRef: "deepseek/m", workspaceRoot: "/proj/a" } as never} running={false}
      onSubmit={submit} onChanged={vi.fn()} onError={vi.fn()} />
  </section>);
  const box = screen.getByRole("combobox", { name: "任务输入" }) as HTMLTextAreaElement;
  fireEvent.drop(screen.getByRole("combobox", { name: "任务输入" }), { dataTransfer: transfer(MD) });
  await waitFor(() => expect(box.value).toBe(attachmentRefSource(MD)));
  expect(attach).not.toHaveBeenCalled();

  await userEvent.setup().click(document.querySelector<HTMLButtonElement>('.shots .shot [data-action="composer.attachment.open"]')!);
  await waitFor(() => expect((screen.getByRole("textbox", { name: "编辑附件文本" }) as HTMLTextAreaElement).value).toBe("之前的记录"));
  expect(read).toHaveBeenCalledWith(`.reasonix/attachments/${MD}`);
  fireEvent.click(screen.getByRole("button", { name: "关闭" }));
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
  expect(String((submit.mock.calls[0] as unknown[])[0])).toBe(`@//${MD}/`);
});
