// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import { Pane } from "./Pane";
import { MockPort } from "../port/mock";
import { boot, STORAGE } from "../i18n";
import type { AgentPort } from "../port/port";
import type { RuntimeView } from "../port/hub";
import type { WireEvent } from "../port/wire";
import type { WorkspaceChange } from "../port/workspace";
import { sessionChangesOf } from "../state/sessionchanges";

afterEach(() => {
  cleanup();
  localStorage.setItem(STORAGE, "zh");
  boot();
  vi.restoreAllMocks();
  sessionChangesOf("p1").clear();
  sessionChangesOf("p2").clear();
});

const gitChange = (path: string, insertions?: number, deletions?: number): WorkspaceChange => ({ path, status: "M", insertions, deletions });
const sessionEvent = (files: { path: string; kind: string; added: number; removed: number }[], added: number, removed: number): WireEvent =>
  ({ kind: "session_changes_updated", sessionChanges: { files, added, removed } }) as WireEvent;

async function open(id: string, git: WorkspaceChange[]) {
  const rt = { id, root: "/w", name: "w" } as RuntimeView;
  const port = new MockPort();
  vi.spyOn(port, "changes").mockImplementation(async () => ({ repo: true, changes: git }));
  let emit: (ev: WireEvent) => void = () => {};
  const subscribe = port.subscribe.bind(port);
  vi.spyOn(port, "subscribe").mockImplementation((onEvent, onGap, bootstrap) => {
    emit = onEvent;
    return subscribe(onEvent, onGap, bootstrap);
  });
  const props = {
    rt, title: "w", active: true, visible: true, sideHost: null, side: false,
    onFocus() {}, onReport() {}, onSessionChanged() {}, pulse: 0, findPulse: 0,
    onSettings() {}, needsProject: false, onOpenProject() {}, onKeepHere() {},
    theme: "dark", dockW: 560, dockMax: 880, onDockW() {},
  };
  const view = render(<Pane {...props} port={port as AgentPort} />);
  await waitFor(() => expect(port.changes).toHaveBeenCalled());
  return { view, send: (ev: WireEvent) => act(() => emit(ev)) };
}

const pill = () => document.querySelector<HTMLButtonElement>(".changedpill");
const row = () => document.querySelector<HTMLDivElement>(".changedpill-row");

describe("the conversation's own change count above the input", () => {
  it("uses the session net, not the whole git work tree, once the kernel sends it", async () => {
    const pane = await open("p1", [gitChange("git-only.go", 99, 99)]);
    await waitFor(() => expect(row()?.getAttribute("data-source")).toBe("workspace"));
    pane.send(sessionEvent([{ path: "mine.go", kind: "created", added: 12, removed: 3 }], 12, 3));
    await waitFor(() => expect(row()?.getAttribute("data-source")).toBe("session"));
    expect(pill()!.getAttribute("aria-label")).toContain("新增 12 行，删除 3 行");
    // One session file, not the git-only file's 99/99.
    expect(pill()!.textContent).toContain("1 个文件已更改");
  });

  it("replaces the snapshot on the next frame and animates the new figure", async () => {
    const pane = await open("p1", []);
    pane.send(sessionEvent([{ path: "a.go", kind: "modified", added: 2, removed: 1 }], 2, 1));
    await waitFor(() => expect(pill()!.querySelectorAll(".rollnum-cell").length).toBeGreaterThan(0));
    pane.send(sessionEvent([
      { path: "a.go", kind: "modified", added: 5, removed: 1 },
      { path: "b.go", kind: "created", added: 10, removed: 0 },
    ], 15, 1));
    await waitFor(() => expect(pill()!.getAttribute("aria-label")).toContain("新增 15 行，删除 1 行"));
    expect(pill()!.textContent).toContain("2 个文件已更改");
  });

  it("never inherits another pane's conversation: each session id has its own net", async () => {
    const first = await open("p1", []);
    first.send(sessionEvent([{ path: "a.go", kind: "modified", added: 7, removed: 2 }], 7, 2));
    await waitFor(() => expect(row()?.getAttribute("data-source")).toBe("session"));
    cleanup();
    // A brand-new pane with a new id, talking to the same kernel, starts empty.
    await open("p2", []);
    expect(row()).toBeNull();
  });

  it("falls back to the whole-workspace list when the session changed nothing", async () => {
    const pane = await open("p1", [gitChange("a.go", 3, 1)]);
    pane.send(sessionEvent([], 0, 0));
    await act(async () => {});
    expect(row()?.getAttribute("data-source")).toBe("workspace");
    expect(pill()!.textContent).toContain("+3−1");
  });
});
