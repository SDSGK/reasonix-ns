// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import "./testkit";
import { Nav } from "./Nav";

afterEach(cleanup);

const base = { at: null, onGo: vi.fn(), onFiles: vi.fn(), onHome: vi.fn(), onRail: vi.fn(), onFeedback: vi.fn(), onNew: vi.fn(), feedbackUnread: 0, shown: true };

describe("the project galaxy rail entry", () => {
  it("sits directly below the new-session button, with its own action", () => {
    const { container } = render(<Nav {...base} />);
    const galaxy = container.querySelector('button[data-action="console.galaxy.open"]')!;
    const newSession = container.querySelector('button[data-action="session.new"]')!;
    expect(galaxy).not.toBeNull();
    expect(newSession.nextElementSibling).toBe(galaxy);
    expect(galaxy.getAttribute("aria-label")).toBe("项目启动");
  });

  it("jumps to the galaxy when clicked", () => {
    const onGalaxy = vi.fn();
    const { container } = render(<Nav {...base} onGalaxy={onGalaxy} />);
    fireEvent.click(container.querySelector('button[data-action="console.galaxy.open"]')!);
    expect(onGalaxy).toHaveBeenCalledTimes(1);
    expect(base.onNew).not.toHaveBeenCalled();
  });

  it("shows no badge when nothing is running", () => {
    const { container } = render(<Nav {...base} galaxyRunning={0} />);
    expect(container.querySelector(".gal-badge")).toBeNull();
  });

  it("shows the running count as a badge", () => {
    const { container } = render(<Nav {...base} galaxyRunning={3} />);
    const badge = container.querySelector(".gal-badge")!;
    expect(badge).not.toBeNull();
    expect(badge.textContent).toBe("3");
  });

  it("caps the badge at 9+", () => {
    const { container } = render(<Nav {...base} galaxyRunning={12} />);
    expect(container.querySelector(".gal-badge")!.textContent).toBe("9+");
  });

  it("marks the entry current while the galaxy is open", () => {
    const { container } = render(<Nav {...base} galaxyOpen />);
    expect(container.querySelector('button[data-action="console.galaxy.open"]')!.getAttribute("aria-current")).toBe("page");
  });
});
