// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DismissProgress, NOTICE_LIFETIME_MS, useAutoDismiss, useDismissSeconds } from "./useAutoDismiss";

afterEach(() => { cleanup(); vi.useRealTimers(); });

function Probe({ active, dismiss }: { active: boolean; dismiss: () => void }) {
  useAutoDismiss(active, dismiss);
  return null;
}

describe("a notice's countdown", () => {
  it("dismisses once after the lifetime", () => {
    vi.useFakeTimers();
    const dismiss = vi.fn();
    render(<Probe active dismiss={dismiss} />);
    act(() => { vi.advanceTimersByTime(NOTICE_LIFETIME_MS - 1); });
    expect(dismiss).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it("does not start when inactive", () => {
    vi.useFakeTimers();
    const dismiss = vi.fn();
    render(<Probe active={false} dismiss={dismiss} />);
    act(() => { vi.advanceTimersByTime(NOTICE_LIFETIME_MS + 5000); });
    expect(dismiss).not.toHaveBeenCalled();
  });

  it("stops the timer when it goes inactive", () => {
    vi.useFakeTimers();
    const dismiss = vi.fn();
    const view = render(<Probe active dismiss={dismiss} />);
    act(() => { vi.advanceTimersByTime(1000); });
    view.rerender(<Probe active={false} dismiss={dismiss} />);
    act(() => { vi.advanceTimersByTime(NOTICE_LIFETIME_MS); });
    expect(dismiss).not.toHaveBeenCalled();
  });

  it("ticks the visible seconds down over the same lifetime", () => {
    vi.useFakeTimers();
    function Seconds() {
      const left = useDismissSeconds(true);
      return <span>{left}</span>;
    }
    const view = render(<Seconds />);
    expect(view.container.textContent).toBe(String(Math.ceil(NOTICE_LIFETIME_MS / 1000)));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(view.container.textContent).toBe(String(Math.ceil(NOTICE_LIFETIME_MS / 1000) - 1));
    act(() => { vi.advanceTimersByTime(NOTICE_LIFETIME_MS); });
    expect(view.container.textContent).toBe("0");
  });

  it("shows a progress bar using the same lifetime", () => {
    const view = render(<Probe active dismiss={() => {}} />);
    // The same lifetime drives the visual bar's animation.
    const bar = render(<DismissProgress />);
    const el = bar.container.querySelector(".dismiss-progress") as HTMLElement;
    expect(el.style.animationDuration).toBe(`${NOTICE_LIFETIME_MS}ms`);
    expect(view.container.firstChild).toBeNull();
  });
});
