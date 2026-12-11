// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "./testkit";
import { PaneTabs, tabPhase, type TabView } from "./PaneTabs";
import type { RuntimeView } from "../port/hub";

afterEach(cleanup);

const rt = (id: string): RuntimeView => ({ id, root: "/w/" + id, name: id }) as RuntimeView;

const tab = (patch: Partial<TabView> = {}): TabView => ({
  rt: rt("t1"),
  title: "session",
  run: "idle",
  live: false,
  ...patch,
});

function draw(tabs: TabView[], onFocus: (id: string) => void = () => {}) {
  const view = render(
    <PaneTabs tabs={tabs} active={tabs[0]?.rt.id ?? ""} showRoot={false}
      onFocus={onFocus} onClose={() => {}} onRename={() => {}} />,
  );
  const el = () => screen.getByRole("tab") as HTMLElement;
  return { view, el, again: (next: TabView[]) => view.rerender(
    <PaneTabs tabs={next} active={next[0]?.rt.id ?? ""} showRoot={false}
      onFocus={onFocus} onClose={() => {}} onRename={() => {}} />,
  ) };
}

describe("t01 · 会话标签四态动画", () => {
  it("derives the phase from facts, with a pending decision outranking a running turn", () => {
    expect(tabPhase({ run: "running", blocked: false, phase: null })).toBe("generating");
    expect(tabPhase({ run: "running", blocked: true, phase: "failed" })).toBe("need-confirm");
    expect(tabPhase({ run: "idle", phase: "failed" })).toBe("failed");
    expect(tabPhase({ run: "idle", phase: "done" })).toBe("done");
    expect(tabPhase({ run: "idle", phase: null })).toBe("idle");
  });

  it("paints all four states on data-phase and adds a short hint only where asked", () => {
    const cases: Array<[TabView, string, string | null]> = [
      [tab({ run: "running" }), "generating", null],
      [tab({ run: "running", blocked: true }), "need-confirm", "需要你确认"],
      [tab({ phase: "failed" }), "failed", "任务失败"],
      [tab({ phase: "done" }), "done", null],
    ];
    for (const [view, phase, hint] of cases) {
      const { el, view: rendered } = draw([view]);
      expect(el().getAttribute("data-phase")).toBe(phase);
      expect(el().querySelector(".ptab-phase-hint")?.textContent ?? null).toBe(hint);
      if (hint) expect(el().getAttribute("title")).toContain(hint);
      rendered.unmount();
      cleanup();
    }
  });

  it("does not clear a continuous state when the tab is focused", async () => {
    const onFocus = vi.fn();
    const { el } = draw([tab({ run: "running", blocked: true })], onFocus);
    await userEvent.click(el());
    expect(onFocus).toHaveBeenCalledWith("t1");
    expect(el().getAttribute("data-phase")).toBe("need-confirm");
  });

  it("clears a one-shot notice in the host's focus handler", async () => {
    function Host() {
      const [notice, setNotice] = useState<"failed" | "done" | undefined>("failed");
      return <PaneTabs tabs={[tab({ phase: notice })]} active="t1" showRoot={false}
        onFocus={() => setNotice(undefined)} onClose={() => {}} onRename={() => {}} />;
    }
    render(<Host />);
    const el = screen.getByRole("tab") as HTMLElement;
    expect(el.getAttribute("data-phase")).toBe("failed");
    await userEvent.click(el);
    expect(el.getAttribute("data-phase")).toBeNull();
    expect(el.querySelector(".ptab-phase-hint")).toBeNull();
  });

  it("registers border and grid keyframes with a static reduced-motion fallback", () => {
    const css = readFileSync(join(process.cwd(), "src/styles/sessiontab-motion.css"), "utf8");
    expect(css).toContain("@keyframes ptab-border-spin");
    expect(css).toContain("@keyframes ptab-grid-slide");
    expect(css).toContain('[data-phase="need-confirm"]');
    expect(css).toContain('[data-phase="failed"]');
    expect(css).toContain('[data-phase="done"]');
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("marks only the selected tab with a filled green triangle that nudges", () => {
    const css = readFileSync(join(process.cwd(), "src/styles/sessiontab-motion.css"), "utf8");
    expect(css).toMatch(/\.ptab\[aria-selected="true"\]\s*\{/);
    expect(css).toMatch(/\.ptab\[aria-selected="true"\]\s*\.pip/);
    // A rounded-corner SVG mask pointing right, filled with the ok colour —
    // a CSS border triangle has hard corners, so the shape comes from stroke-linejoin:round.
    expect(css).toMatch(/data:image\/svg\+xml/);
    expect(css).toMatch(/stroke-linejoin='round'/);
    expect(css).toMatch(/background:\s*var\(--ok\)/);
    expect(css).toMatch(/mask:\s*var\(--ptab-current-tri\)/);
    expect(css).toMatch(/animation:\s*ptab-current-nudge\s+2\.6s\b/);
    const nudge = css.slice(css.indexOf("@keyframes ptab-current-nudge"));
    expect(nudge).toMatch(/translateX\(-2px\)/);
    expect(nudge).toMatch(/translateX\(2px\)/);
  });
});
