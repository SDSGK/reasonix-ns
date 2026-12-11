// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { Workspaces } from "./Workspaces";
import { projectAliases, resetProjectAlias } from "./projectAlias";

vi.mock("../port/host", () => ({ host: () => ({ revealsFiles: () => true }) }));

beforeEach(() => {
  localStorage.clear();
  for (const root of Object.keys(projectAliases.all())) resetProjectAlias(root);
});
afterEach(cleanup);

function draw() {
  const tree = [{ root: "/proj", name: "proj", remembered: true, sessions: [] }] as never;
  render(<Workspaces hub={{ revealWorkspace: vi.fn().mockResolvedValue(undefined), openWithTargets: async () => [] } as never}
    tree={tree} treeRead runtimes={[]} active="" folded={new Set()} onFold={vi.fn()}
    reload={vi.fn().mockResolvedValue(undefined)} onOpen={vi.fn().mockResolvedValue(undefined)}
    onFocus={() => {}} onClose={async () => {}} liveIds={() => []} runs={{}} onRename={() => {}}
    onError={vi.fn()} adder={{} as never} />);
  return screen.getByText("proj", { selector: ".wsname" }).closest<HTMLElement>('[role="treeitem"]')!;
}

it("renames a project's display name from its menu and restores the folder name", async () => {
  const row = draw();
  fireEvent.contextMenu(row);
  await userEvent.click(screen.getByRole("menuitem", { name: "修改显示名称" }));
  const input = screen.getByRole("textbox", { name: "修改显示名称" }) as HTMLInputElement;
  expect(input.placeholder).toBe("proj");
  await userEvent.clear(input);
  await userEvent.type(input, "我的项目{Enter}");

  await waitFor(() => expect(screen.getByText("我的项目", { selector: ".wsname" })).toBeTruthy());
  expect(projectAliases.read("/proj")).toBe("我的项目");
  // The disk name is untouched and the row still points at the same root.
  expect(screen.queryByText("proj", { selector: ".wsname" })).toBeNull();

  fireEvent.contextMenu(screen.getByText("我的项目", { selector: ".wsname" }).closest<HTMLElement>('[role="treeitem"]')!);
  await userEvent.click(screen.getByRole("menuitem", { name: "修改显示名称" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "默认" }));
  await waitFor(() => expect(screen.getByText("proj", { selector: ".wsname" })).toBeTruthy());
  expect(projectAliases.read("/proj")).toBeUndefined();
});
