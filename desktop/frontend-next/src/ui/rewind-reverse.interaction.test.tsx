// @vitest-environment jsdom
import "./testkit";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Pane } from "./Pane";
import { MockPort } from "../port/mock";
import type { HistoryMessage, RewindResult } from "../port/port";
import type { RuntimeView } from "../port/hub";

afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

// Two turns, so the rewindable suffix is more than the single row a one-turn
// session would leave: the marks and their bottom-relative order are visible.
const HISTORY: HistoryMessage[] = [
  { role: "user", content: "first question", msgIndex: 0 },
  { role: "assistant", content: "first answer", msgIndex: 1 },
  { role: "user", content: "second question", msgIndex: 2 },
  { role: "assistant", content: "second answer", msgIndex: 3 },
];

const rt = { id: "p1", root: "/sample", name: "Sample" } as RuntimeView;
const props = {
  rt, title: "Sample", active: true, visible: true, sideHost: null, side: false,
  onFocus() {}, onReport() {}, onSessionChanged() {}, pulse: 0, findPulse: 0,
  onSettings() {}, needsProject: false, onOpenProject() {}, onKeepHere() {},
  theme: "dark", dockW: 560, dockMax: 880, onDockW() {},
};

const exits = () => [...document.querySelectorAll<HTMLElement>(".enterbox[data-exit]")];

async function setup(result: RewindResult = { ok: true, conversationOk: true }) {
  const port = new MockPort();
  let history = HISTORY;
  vi.spyOn(port, "history").mockImplementation(async () => history);
  vi.spyOn(port, "checkpoints").mockImplementation(async () => history.filter((m) => m.role === "user").map((m, i) => ({
    turn: i + 1, prompt: m.content, files: 1, msgIndex: m.msgIndex,
  })));
  vi.spyOn(port, "prepareRewind").mockImplementation(async (turn) => ({
    planId: `plan-${turn}`, turn, coverage: "full", canFiles: true, canConversation: true,
    fileCount: 1, requiresConfirmation: false,
  }));
  vi.spyOn(port, "commitRewind").mockImplementation(async (planId) => {
    if (result.conversationOk) history = history.slice(0, (Number(planId.slice(5)) - 1) * 2);
    return result;
  });
  vi.spyOn(port, "submit").mockResolvedValue({ itemId: "sent-1", disposition: "queued_followup" });
  render(<Pane {...props} port={port} />);
  await screen.findAllByRole("button", { name: "回到这里" });
  return { port };
}

function regenerate() {
  fireEvent.click(screen.getAllByRole("button", { name: "重新生成" }).at(-1)!);
  fireEvent.click(screen.getByRole("menuitem", { name: /按当前配置重试/ }));
}

it("regenerate marks the tail bottom-up and commits only after the shrink-out", async () => {
  const { port } = await setup();
  regenerate();
  // The gate runs after prepareRewind resolves, so the marks land a microtask
  // later — still well inside the window before the 280ms commit timer.
  await waitFor(() => expect(exits().length).toBeGreaterThan(0), { timeout: 1000 });
  const marked = exits();
  // The last mark is the bottommost row: it leads the reverse animation.
  expect(marked.at(-1)!.style.getPropertyValue("--i")).toBe("0");
  expect(port.commitRewind).not.toHaveBeenCalled();
  await waitFor(() => expect(port.commitRewind).toHaveBeenCalledExactlyOnceWith("plan-2"), { timeout: 3000 });
  await waitFor(() => expect(port.submit).toHaveBeenCalledWith("second question", undefined), { timeout: 3000 });
});

it("resend marks the same tail before committing the edited words", async () => {
  const { port } = await setup();
  fireEvent.click(screen.getAllByRole("button", { name: "改写" }).at(-1)!);
  const edit = screen.getByRole("textbox", { name: "改写这条消息" });
  fireEvent.change(edit, { target: { value: "a new question" } });
  fireEvent.click(screen.getByRole("button", { name: "改完重发" }));
  await waitFor(() => expect(exits().length).toBeGreaterThan(0), { timeout: 1000 });
  expect(port.commitRewind).not.toHaveBeenCalled();
  await waitFor(() => expect(port.submit).toHaveBeenCalledWith("a new question", undefined), { timeout: 3000 });
});

it("a checkpoint rewind marks the tail before its commit", async () => {
  const { port } = await setup();
  fireEvent.click(screen.getAllByRole("button", { name: "回到这里" }).at(-1)!);
  fireEvent.click(screen.getByRole("menuitem", { name: /只回退对话/ }));
  await waitFor(() => expect(exits().length).toBeGreaterThan(0), { timeout: 1000 });
  expect(port.commitRewind).not.toHaveBeenCalled();
  await waitFor(() => expect(port.commitRewind).toHaveBeenCalledExactlyOnceWith("plan-2"), { timeout: 3000 });
});

it("reduced motion skips the phase but still commits", async () => {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
    ...media, media: query, matches: query.includes("prefers-reduced-motion"),
  }) as MediaQueryList);
  const { port } = await setup();
  regenerate();
  await waitFor(() => expect(port.commitRewind).toHaveBeenCalledExactlyOnceWith("plan-2"), { timeout: 1000 });
  expect(exits().length).toBe(0);
});

it("a failed commit still clears the exit marks", async () => {
  const { port } = await setup();
  vi.mocked(port.commitRewind).mockRejectedValueOnce(new Error("checkpoint is gone"));
  regenerate();
  await waitFor(() => expect(exits().length).toBeGreaterThan(0), { timeout: 1000 });
  await waitFor(() => expect(port.commitRewind).toHaveBeenCalled(), { timeout: 3000 });
  await screen.findByText("checkpoint is gone");
  expect(exits().length).toBe(0);
});
