// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { SessionPagingMore } from "./SessionPagingMore";
import type { TreeWorkspace } from "../port/hub";

afterEach(cleanup);

const ws = (): TreeWorkspace => ({ root: "/w", name: "w", total: 8, sessions: [] } as TreeWorkspace);

describe("session load-more button", () => {
  it("says load more, without a remaining count", () => {
    render(<SessionPagingMore ws={ws()} paging={{}} pagedScope hidden={2} remaining={0} atCap={false}
      onReveal={() => {}} onMore={() => {}} />);
    const button = screen.getByRole("button", { name: "加载更多" });
    expect(button.textContent).toBe("加载更多");
    expect(button.textContent).not.toMatch(/\d/);
  });

  it("centers its label at a smaller size in the rail", () => {
    const app = readFileSync(resolve(process.cwd(), "src/styles/app.css"), "utf8");
    const tree = readFileSync(resolve(process.cwd(), "src/styles/treerows.css"), "utf8");
    const base = app.match(/\.sessmore\s*\{[^}]*\}/)?.[0] ?? "";
    const rail = tree.match(/\.rail \.sessmore\s*\{[^}]*\}/)?.[0] ?? "";
    expect(base).toContain("text-align: center");
    expect(base).toMatch(/font:[^;]*var\(--fs-micro\)/);
    expect(rail).toContain("text-align: center");
    expect(rail).not.toContain("text-align: left");
    expect(rail).not.toMatch(/padding-left:/);
  });
});
