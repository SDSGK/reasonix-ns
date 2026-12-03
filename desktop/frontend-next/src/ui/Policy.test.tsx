// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { Policy } from "./Policy";
import studioCss from "../styles/studio.css?raw";
import policyGroupCss from "../styles/policy-group.css?raw";
import { MockPort } from "../port/mock";
import type { AgentPort, ApprovalMode, SessionStatus } from "../port/port";

afterEach(cleanup);

const status = (mode: ApprovalMode = "ask") =>
  ({ preset: "balanced", effort: "auto", toolApprovalMode: mode } as SessionStatus);

function draw(mode: ApprovalMode = "ask", onBoundary?: () => void) {
  const onChanged = vi.fn();
  const port = new MockPort() as unknown as AgentPort;
  const view = render(<Policy port={port} status={status(mode)} onChanged={onChanged} onBoundary={onBoundary} />);
  return { ...view, port, onChanged };
}

describe("execution permission control", () => {
  it("names the committed permission directly", () => {
    const { container } = draw();
    expect(container.querySelector('[data-action="chrome.policy"]')?.getAttribute("aria-label")).toBe("执行权限：询问");
    expect(container.querySelector(".policy")?.hasAttribute("data-quiet")).toBe(true);
  });

  it("keeps the dangerous state visible on the closed trigger", () => {
    const { container } = draw("yolo");
    expect(container.querySelector(".polrisk")?.textContent).toContain("全部放行");
    expect(container.querySelector(".polwarn svg")).not.toBeNull();
  });

  it("draws its chevron with the icon every other picker uses", () => {
    const { container } = draw("yolo");
    const chevron = container.querySelector(".studio-control-chevron");
    expect(chevron?.tagName.toLowerCase()).toBe("svg");
    expect(chevron?.querySelector("path")?.getAttribute("d")).toBe("m6 9 6 6 6-6");
  });

  it.each(["light", "dark"])("draws the warning icon, label and chevron in one colour in the %s theme", (theme) => {
    const sheet = document.createElement("style");
    sheet.textContent = studioCss;
    document.head.append(sheet);
    document.documentElement.dataset.theme = theme;
    try {
      const { container } = draw("yolo");
      container.classList.add("turntools");
      const colour = (selector: string) => getComputedStyle(container.querySelector(selector)!).color;
      expect(colour(".policy .ic")).not.toBe("");
      expect(colour(".policy .ic")).toBe(colour(".policy .lb"));
      expect(colour(".policy .studio-control-chevron")).toBe(colour(".policy .lb"));
    } finally {
      sheet.remove();
      delete document.documentElement.dataset.theme;
    }
  });

  it("contains permission choices only", async () => {
    draw();
    await userEvent.click(screen.getByRole("button", { name: "执行权限：询问" }));
    const group = screen.getByRole("group", { name: "执行权限" });
    expect(group.textContent).toMatch(/询问.*自动批准.*全部放行/s);
    expect(group.textContent).not.toMatch(/不询问/);
    expect(group.textContent).not.toMatch(/高级执行设置|均衡|交付|思考强度/);
  });

  it("opens the sandbox boundary from the same layer", async () => {
    const onBoundary = vi.fn();
    draw("ask", onBoundary);
    await userEvent.click(screen.getByRole("button", { name: "执行权限：询问" }));
    await userEvent.click(screen.getByRole("button", { name: /沙盒与运行边界/ }));
    expect(onBoundary).toHaveBeenCalledTimes(1);
  });

  // The choices are two kinds of thing, and the menu says so: the two that
  // ask under one title, the two that stop asking under another. A reader
  // should not have to know which is which to know which group a choice is
  // in.
  it("sorts the choices into the two risks, each under a title and a paragraph", async () => {
    const { container } = draw();
    await userEvent.click(screen.getByRole("button", { name: "执行权限：询问" }));
    const groups = [...container.querySelectorAll<HTMLElement>(".studio-policy-group")];
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.getAttribute("data-risk"))).toEqual(["low", "high"]);
    const title = (g: HTMLElement) => g.querySelector(".studio-policy-group-head b")?.textContent;
    const paragraph = (g: HTMLElement) => g.querySelector(".studio-policy-group-head p")?.textContent;
    const rows = (g: HTMLElement) => [...g.querySelectorAll(".studio-permission-option b")].map((b) => b.textContent);
    expect(title(groups[0])).toBe("低风险");
    expect(title(groups[1])).toBe("高风险");
    // Each group says what it holds, in a paragraph of its own.
    expect(paragraph(groups[0])).toBeTruthy();
    expect(paragraph(groups[1])).toBeTruthy();
    expect(paragraph(groups[0])).not.toBe(paragraph(groups[1]));
    // The two that ask are above the two that stop asking.
    expect(rows(groups[0])).toEqual(["询问", "自动批准"]);
    expect(rows(groups[1])).toEqual(["全部放行", "全部放行（打破沙箱）"]);
  });

  // The title and the paragraph under it are told apart by their type, not
  // by a colour: a heading that is no bigger than the paragraph under it
  // reads as one more line of the same text.
  it("tells the group's title from the paragraph under it", () => {
    const head = policyGroupCss.match(/\.studio-policy-group-head b \{([^}]*)\}/)?.[1] ?? "";
    const paragraph = policyGroupCss.match(/\.studio-policy-group-head p \{([^}]*)\}/)?.[1] ?? "";
    expect(head).toMatch(/--w-med/);
    expect(head).toMatch(/--fs-meta/);
    expect(paragraph).toMatch(/--w-reg/);
    expect(paragraph).toMatch(/--fs-micro/);
    // Chinese has no capitals, and wide tracking only pulls the characters
    // apart.
    expect(head).not.toMatch(/text-transform/);
    expect(head).not.toMatch(/letter-spacing/);
  });

  // The icon and the words beside it are centred on the same line: the
  // glyph is a 14px box and the label a 14px line, so neither rides above
  // the other.
  it("centres the icon and the label on one line", () => {
    const icon = studioCss.match(/\.turntools \.policy > \.mode \.ic \{([^}]*)\}/)?.[1] ?? "";
    const label = studioCss.match(/\.turntools \.policy \.lb \{([^}]*)\}/)?.[1] ?? "";
    expect(icon).toMatch(/width:\s*14px/);
    expect(icon).toMatch(/height:\s*14px/);
    expect(icon).toMatch(/place-items:\s*center/);
    expect(label).toMatch(/line-height:\s*14px/);
  });

  // Every level of the menu is separated by the same hairline. A line that
  // says "this is a bigger boundary" for one level only draws the eye to the
  // place the hierarchy is weakest.
  it("separates every level of the menu by the same hairline", () => {
    const css = studioCss + policyGroupCss;
    const lines = [...css.matchAll(/^\.(studio-policy-head|studio-policy-group-head|studio-policy-note) \{([^}]*)\}/gm)];
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const [, , body] of lines) {
      expect(body).toMatch(/border-(top|bottom):\s*1px solid var\(--hair\)/);
    }
  });

  it("draws nothing before the kernel has answered", () => {
    const { container } = render(
      <Policy port={new MockPort() as unknown as AgentPort} status={null} onChanged={() => {}} />,
    );
    expect(container.querySelector(".policy")).toBeNull();
  });
});
