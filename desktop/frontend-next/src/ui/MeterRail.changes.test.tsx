// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "./testkit";
import { MeterRail } from "./MeterRail";
import type { WorkspaceChange } from "../port/workspace";

afterEach(cleanup);

function rail(changes: WorkspaceChange[], onOpenChanges = vi.fn()) {
  const view = render(
    <MeterRail
      tps={0} trail={[]} running={false} speed={{ output: 0, modelSeconds: 0, average: 0, firstToken: 0 }}
      metrics={{ hit: 0, miss: 0 }} ctx={null} mcp={[]} compact={{ phase: "idle" } as never} cost={[]} wallet={{} as never}
      hideAmounts={false} jobs={[]} onSettings={vi.fn()} onCancelJob={vi.fn(async () => {})}
      changes={changes} onOpenChanges={onOpenChanges}
    />,
  );
  return { ...view, onOpenChanges };
}

const change = (path: string, insertions?: number, deletions?: number): WorkspaceChange => ({
  path, status: "M", insertions, deletions,
});

describe("the workspace diff in the meter rail", () => {
  it("shows the whole worktree's files and line totals at the bottom", () => {
    rail([change("a.ts", 12, 3), change("b.ts", 8, 5)]);
    const button = screen.getByRole("button", { name: /2 个文件已更改.*新增 20 行.*删除 8 行/ });
    expect(button.textContent).toContain("2 个文件已更改");
    expect(button.textContent).toContain("+20");
    expect(button.textContent).toContain("−8");
  });

  it("opens the workbench change list when clicked", () => {
    const { onOpenChanges } = rail([change("a.ts", 1, 0)]);
    fireEvent.click(screen.getByRole("button", { name: /1 个文件已更改/ }));
    expect(onOpenChanges).toHaveBeenCalledTimes(1);
  });

  it("stays out of the way when the workspace has no changes", () => {
    rail([]);
    expect(screen.queryByRole("button", { name: /文件已更改/ })).toBeNull();
  });

  it("omits line counts when git did not count them", () => {
    rail([change("a.ts")]);
    const button = screen.getByRole("button", { name: /1 个文件已更改/ });
    expect(button.textContent).toContain("1 个文件已更改");
    expect(button.textContent).not.toContain("+0");
  });
});
