// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useFind } from "./usefind";

afterEach(cleanup);

// The pulse belongs to the window, and a pane mounted later is handed the
// count the window has already reached. Only a pulse that arrives afterwards
// is an ask, so a pane that opens with the window does not answer an ask it
// was never given.
function Ask({ pulse, togglePulse = 0, active = true }: { pulse: number; togglePulse?: number; active?: boolean }) {
  const find = useFind([], pulse, active, () => {}, togglePulse);
  return <span data-testid="state" data-open={find.open ? "yes" : "no"} />;
}

const opened = () => document.querySelector('[data-testid="state"]')?.getAttribute("data-open") === "yes";

describe("a pane that mounts after the window has already asked", () => {
  it("does not open the find bar for an ask that came before it existed", () => {
    render(<Ask pulse={1} />);
    expect(opened()).toBe(false);
  });

  it("opens for an ask that arrives while it is there", () => {
    function Growing() {
      const [pulse, setPulse] = useState(0);
      useEffect(() => setPulse(1), []);
      return <Ask pulse={pulse} />;
    }
    render(<Growing />);
    expect(opened()).toBe(true);
  });

  it("does not switch the bar for a toggle that came before it existed", () => {
    render(<Ask pulse={0} togglePulse={1} />);
    expect(opened()).toBe(false);
  });
});
