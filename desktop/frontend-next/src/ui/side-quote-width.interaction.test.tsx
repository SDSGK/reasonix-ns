// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { useEffect, useRef } from "react";
import { cleanup, render } from "@testing-library/react";
import { SidePanel } from "./SidePanel";
import { useSideSession } from "./sidesession";
import { MockPort } from "../port/mock";
import type { AgentPort } from "../port/port";
import sidepanelCss from "../styles/sidepanel.css?raw";

afterEach(cleanup);

// jsdom has no layout, so the rules themselves are what is held: a grid column
// whose floor is min-content lets a long quote widen the column past the panel,
// and the remove button goes with it. The floor has to be zero.
function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const all = [...sidepanelCss.matchAll(new RegExp(String.raw`(?:^|\n)\s*${escaped}\s*\{([^}]*)\}`, "g"))];
  return all.map((m) => m[1]).join(";");
}

function Drawer({ port, quote }: { port: AgentPort; quote: string }) {
  const session = useSideSession(port);
  // Seeded once, from an effect: quoting during render would set state on
  // every pass and never settle.
  const seeded = useRef(false);
  const add = session.quote;
  useEffect(() => {
    if (seeded.current) return;
    seeded.current = true;
    add(quote);
    add(quote + "（第二段）");
  }, [add, quote]);
  return <SidePanel session={session} scope="test" onClose={() => {}} />;
}

describe("a quoted passage too long for the panel", () => {
  const LONG = "很长的一段引用文字".repeat(80);

  it("keeps the quote list inside the panel's own width", () => {
    const port = new MockPort() as unknown as AgentPort;
    const { container } = render(<Drawer port={port} quote={LONG} />);

    const list = container.querySelector(".sidequotes");
    expect(list).toBeTruthy();
    // Two quotes, each with the button that takes it back.
    expect(list!.querySelectorAll("li")).toHaveLength(2);
    expect(list!.querySelectorAll("li button")).toHaveLength(2);
  });

  it("floors every column the quote sits in at zero, not min-content", () => {
    // The footer's column, and the list's own column inside it: both would be
    // widened by a quote that never wraps unless the floor is zero.
    expect(rule(".sidecontent > footer")).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(rule(".sidequotes")).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    // The passage gives way; the button that removes it does not.
    const span = rule(".sidequotes li span");
    expect(span).toMatch(/min-width:\s*0/);
    expect(span).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule(".sidequotes li button")).toMatch(/flex:\s*none/);
  });
});