// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { Composer } from "./Composer";
import { UserCard } from "./cards/UserCard";
import { splitHeld, wrapHeld } from "./composerChips";
import { MockPort } from "../port/mock";
import type { AgentPort, SessionStatus } from "../port/port";
import type { Item } from "../state/session";
import { t } from "../i18n";

afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });


const longBody = Array.from({ length: 81 }, (_, i) => `line ${i}`).join("\n");

const status = (over: Partial<SessionStatus> = {}) =>
  ({ preset: "balanced" as const, effort: "auto", toolApprovalMode: "ask" as const, plan: false, modelRef: "deepseek/deepseek-v4-pro", ...over }) as SessionStatus;

function draw(over: { onSubmit?: (text: string) => Promise<boolean>; quote?: { n: number; text: string; turn?: number } } = {}) {
  const port = new MockPort();
  const onSubmit = vi.fn(async (_text: string) => true);
  const view = render(
    <Composer
      port={port as unknown as AgentPort}
      status={status()}
      running={false}
      quote={over.quote}
      onSubmit={over.onSubmit ?? onSubmit}
      onChanged={vi.fn()}
      onError={vi.fn()}
    />,
  );
  const box = view.container.querySelector('textarea[aria-label="任务输入"]') as HTMLTextAreaElement;
  return { ...view, box, port, onSubmit: over.onSubmit ?? onSubmit };
}

describe("composer expand", () => {
  it("shows the icon once typed content overflows the capped box, without any paste", async () => {
    const { box } = draw();
    // jsdom does not lay out textareas, so model the box that fitRoom caps:
    // content taller than the visible box -> the real scrollbar case.
    Object.defineProperty(box, "clientHeight", { configurable: true, value: 220 });
    Object.defineProperty(box, "scrollHeight", { configurable: true, value: 600 });
    await userEvent.type(box, "a long draft");
    expect(await screen.findByRole("button", { name: t("composer.expand_input") })).toBeTruthy();
  });

  it("offers the expand control only when the box is crowded", async () => {
    const { box } = draw();
    expect(screen.queryByRole("button", { name: t("composer.expand_input") })).toBeNull();
    fireEvent.paste(box, { clipboardData: { files: [], getData: () => longBody } });
    expect(await screen.findByRole("button", { name: t("composer.expand_input") })).toBeTruthy();
    // 主输入框与 chip 原位保留：弹窗还没开，chip 已经在原处。
    expect(screen.getByText(t("composer.n_lines_put_it_back", { n: 81 }))).toBeTruthy();
  });

  it("edits the same draft in both boxes and closes on Escape with focus restored", async () => {
    const { box } = draw();
    fireEvent.paste(box, { clipboardData: { files: [], getData: () => longBody } });
    const toggle = await screen.findByRole("button", { name: t("composer.expand_input") });
    const user = userEvent.setup();
    await user.click(toggle);
    const dialog = await screen.findByRole("dialog");
    const area = dialog.querySelector("textarea") as HTMLTextAreaElement;
    expect(document.activeElement).toBe(area);
    await user.type(area, "第一段");
    expect(box.value).toBe("第一段");
    fireEvent.change(box, { target: { value: "第二段", selectionStart: 3 } });
    await waitFor(() => expect(area.value).toBe("第二段"));

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: t("composer.expand_input") }));
  });

  it("closes when the backdrop is pressed", async () => {
    const { box } = draw();
    fireEvent.paste(box, { clipboardData: { files: [], getData: () => longBody } });
    await userEvent.setup().click(await screen.findByRole("button", { name: t("composer.expand_input") }));
    await screen.findByRole("dialog");
    fireEvent.mouseDown(document.querySelector(".composer-expand-backdrop")!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("opens a nested editor that writes the body back to the shot", async () => {
    const onSubmit = vi.fn(async (_text: string) => true);
    const { box } = draw({ onSubmit });
    fireEvent.paste(box, { clipboardData: { files: [], getData: () => longBody } });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: t("composer.expand_input") }));
    const outer = await screen.findByRole("dialog");
    // 展开窗内也有一排编辑入口；两层同时存在时用 aria-labelledby 区分。
    const edit = [...outer.querySelectorAll("button")].find((b) => b.textContent === t("composer.edit_held_paste"))!;
    await user.click(edit);
    const inner = await screen.findByRole("dialog", { name: t("composer.edit_held_paste") });
    const area = inner.querySelector("textarea") as HTMLTextAreaElement;
    expect(area.value).toBe(longBody);
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: t("composer.edit_held_paste") })).toBeNull());
    expect(screen.getByRole("dialog", { name: t("composer.expand_editor") })).toBeTruthy();

    const editAgain = screen.getAllByRole("button", { name: t("composer.edit_held_paste") })[0];
    await user.click(editAgain);
    const again = await screen.findByRole("dialog", { name: t("composer.edit_held_paste") });
    fireEvent.change(again.querySelector("textarea")!, { target: { value: "改过的正文" } });
    fireEvent.click(again.querySelector('[data-action="composer.held.save"]')!);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: t("composer.edit_held_paste") })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: t("common.send") }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const sent = String(onSubmit.mock.calls[0][0]);
    expect(sent).toContain("改过的正文");
    expect(sent).not.toContain("line 7");
  });

  it("marks unsaved pastes and quotes so the sent text keeps every segment", async () => {
    const onSubmit = vi.fn(async (_text: string) => true);
    const { box } = draw({ onSubmit, quote: { n: 1, text: "被选中的一句", turn: 3 } });
    fireEvent.change(box, { target: { value: "请总结", selectionStart: 3 } });
    fireEvent.paste(box, { clipboardData: { files: [], getData: () => longBody } });
    fireEvent.click(screen.getByRole("button", { name: t("common.send") }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const sent = String(onSubmit.mock.calls[0][0]);
    const segments = splitHeld(sent).filter((p) => typeof p !== "string");
    expect(segments.map((p) => (p as { kind: string }).kind)).toEqual(["quote", "paste"]);
    expect(sent).toContain("被选中的一句");
    expect(sent).toContain("line 7");
    expect(sent).toContain("请总结");
  });
});

describe("folded message body", () => {
  const item = (text: string) => ({ t: "user", id: "u1", text }) as Extract<Item, { t: "user" }>;

  it("shows an underlined anchor instead of the pasted blob, and opens it read-only", async () => {
    const body = "log line 1\nlog line 2";
    const view = render(<UserCard item={item(`看一下\n\n${wrapHeld("paste", body, "fixed-id")}`)} />);
    expect(view.container.textContent).toContain("看一下");
    expect(view.container.textContent).not.toContain("log line 1");
    const anchor = screen.getByRole("button", { name: t("composer.held_paste_anchor", { n: 2 }) });
    expect(anchor.className).toContain("composer-held-anchor");
    await userEvent.setup().click(anchor);
    const dialog = await screen.findByRole("dialog", { name: t("composer.held_paste_title") });
    expect((dialog.querySelector(".composer-held-body") as HTMLElement).textContent).toBe(body);
    expect(dialog.querySelector("textarea")).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("leaves an ordinary message untouched", () => {
    const view = render(<UserCard item={item("只是一句普通的话")} />);
    expect(view.container.textContent).toContain("只是一句普通的话");
    expect(screen.queryByRole("button", { name: /粘贴内容|引用内容/ })).toBeNull();
  });
});
