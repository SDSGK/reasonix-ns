// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { ToolCard } from "./ToolCard";
import { openCards } from "./openCards";

afterEach(cleanup);

// A reader wants to know how much a write changed without opening anything.
// The counts belong in the card's title row, next to the name of the tool.
describe("the line counts a write made", () => {
  it("shows them in the title row, where the name of the tool is", () => {
    const { container } = render(
      <ToolCard
        tool={{ id: "w", name: "edit_file", args: '{"path":"src/App.tsx"}', diff: "@@ -1 +1 @@\n-old\n+new\n", added: 3, removed: 1, readOnly: false }}
        running={false}
      />,
    );
    const title = container.querySelector("summary.hl") ?? container.querySelector(".hl");
    const delta = title?.querySelector(".tool-delta");
    expect(delta?.textContent).toBe("+3−1");
    expect(delta?.querySelector(".edit-delta-added")?.textContent).toBe("+3");
    expect(delta?.querySelector(".edit-delta-removed")?.textContent).toBe("−1");
  });

  it("counts the diff itself when the host sent no numbers", () => {
    const { container } = render(
      <ToolCard tool={{ id: "w", name: "edit_file", diff: "+one\n+two\n-three\n", readOnly: false }} running={false} />,
    );
    expect(container.querySelector(".tool-delta")?.textContent).toBe("+2−1");
  });

  // A shell command can rewrite a file in ways the host never sees line by
  // line: there is no count, and none may be invented to stand in for it.
  it("invents no count for a shell call", () => {
    const { container } = render(
      <ToolCard tool={{ id: "b", name: "bash", args: '{"command":"sed -i s/a/b/ x.go"}', output: "done", readOnly: false }} running={false} />,
    );
    expect(container.querySelector(".tool-delta")).toBeNull();
  });

  // A change with no line to count is still a change. It says so, rather than
  // claiming that zero lines were added and zero removed.
  it("marks a change that has no line count", () => {
    const { container } = render(
      <ToolCard tool={{ id: "b", name: "write_file", args: '{"path":"a.bin"}', diff: "(binary file — no line counts)", readOnly: false }} running={false} />,
    );
    const delta = container.querySelector(".tool-delta");
    expect(delta?.textContent).toBe("±");
    expect(delta?.querySelector(".edit-delta-nocount")).toBeTruthy();
    expect(delta?.querySelector(".edit-delta-added")).toBeNull();
    // Opened, the card says why there is no count.
    openCards(container);
    expect(container.querySelector(".bound")?.textContent).toBe("(binary file — no line counts)");
  });

  it("says nothing about lines when the call changed no file", () => {
    const { container } = render(
      <ToolCard tool={{ id: "r", name: "read_file", output: "hello", readOnly: true }} running={false} />,
    );
    expect(container.querySelector(".tool-delta")).toBeNull();
  });
});
