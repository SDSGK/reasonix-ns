// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import { Pane } from "./Pane";
import { MockPort } from "../port/mock";
import type { AgentPort } from "../port/port";
import type { RuntimeView } from "../port/hub";
import type { WireEvent } from "../port/wire";
import { MODEL_MEMORY_KEY, modelMemoryKey } from "./modelMemory";
import { markOpenedNew } from "./newsession";

afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

const props = {
  title: "w", active: true, visible: true, sideHost: null, side: false,
  onFocus() {}, onReport() {}, onSessionChanged() {}, pulse: 0, findPulse: 0,
  onSettings() {}, needsProject: false, onOpenProject() {}, onKeepHere() {},
  theme: "dark", dockW: 560, dockMax: 880, onDockW() {},
};
const rtOf = (id: string, root = "/w") => ({ id, root, name: "w" }) as RuntimeView;

// A pane whose stream the test holds, so a turn can begin in it.
function mount(id = "p1", root = "/w") {
  const port = new MockPort();
  let emit: (ev: WireEvent) => void = () => {};
  const subscribe = port.subscribe.bind(port);
  vi.spyOn(port, "subscribe").mockImplementation((onEvent, onGap, bootstrap) => {
    emit = onEvent;
    return subscribe(onEvent, onGap, bootstrap);
  });
  render(<Pane {...props} rt={rtOf(id, root)} port={port as unknown as AgentPort} />);
  return { port, send: (ev: Partial<WireEvent>) => act(() => emit(ev as WireEvent)) };
}

describe("the model a browser remembers", () => {
  it("is the model the turn that began ran on", async () => {
    const { send } = mount("p1", "/w");
    send({ kind: "turn_started", modelRef: "alpha/second" });
    await waitFor(() => expect(localStorage.getItem(modelMemoryKey("/w"))).toBe("alpha/second"));
    expect(localStorage.getItem(MODEL_MEMORY_KEY)).toBe("alpha/second");
  });

  it("falls back to the session's model when the turn names none", async () => {
    const { port, send } = mount("p2", "/w");
    const status = await port.status();
    await waitFor(() => expect(document.body.textContent).toContain("deepseek-v4-pro"));
    send({ kind: "turn_started" });
    await waitFor(() => expect(localStorage.getItem(modelMemoryKey("/w"))).toBe(status.modelRef));
  });

  it("is not written into another project's reading", async () => {
    const { send } = mount("p3", "/w");
    send({ kind: "turn_started", modelRef: "alpha/second" });
    await waitFor(() => expect(localStorage.getItem(modelMemoryKey("/w"))).toBe("alpha/second"));
    expect(localStorage.getItem(modelMemoryKey("/other"))).toBeNull();
  });

  it("is what a pane opened as new starts on", async () => {
    localStorage.setItem(MODEL_MEMORY_KEY, "alpha/second");
    const port = new MockPort();
    vi.spyOn(port, "models").mockResolvedValue([
      { ref: "alpha/first", provider: "alpha", model: "first", vendor: "alpha.example", default: true },
      { ref: "alpha/second", provider: "alpha", model: "second", vendor: "alpha.example" },
    ]);
    const status = await port.status();
    vi.spyOn(port, "status").mockResolvedValue({ ...status, modelRef: "alpha/first" });
    const setModel = vi.spyOn(port, "setModel").mockResolvedValue(undefined);
    markOpenedNew("p4");
    render(<Pane {...props} rt={rtOf("p4")} port={port as unknown as AgentPort} />);
    await waitFor(() => expect(setModel).toHaveBeenCalledWith("alpha/second"));
  });
});
