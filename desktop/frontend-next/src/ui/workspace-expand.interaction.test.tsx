// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { Workspaces } from "./Workspaces";
import type { TreeWorkspace } from "../port/hub";

afterEach(cleanup);

const SESSION = "/w/.reasonix/sessions/20260924-120000.jsonl";
const VERSION = "/w/.reasonix/sessions/20260924-130000-version.jsonl";

function Tree({ folded: shut }: { folded?: string[] } = {}) {
  const [folded, setFolded] = useState(new Set<string>(shut ?? []));
  const tree: TreeWorkspace[] = [{
    root: "/w",
    name: "w",
    remembered: true,
    sessions: [{
      path: SESSION,
      name: "20260924-120000",
      title: "the conversation",
      versions: [{ path: VERSION, name: "version", title: "the earlier one", turns: 4 }],
    }],
  } as TreeWorkspace];
  return (
    <Workspaces
      hub={{} as never}
      tree={tree}
      treeRead
      runtimes={[]}
      active=""
      folded={folded}
      onFold={(root, shut) => setFolded(shut ? new Set([root]) : new Set())}
      reload={async () => {}}
      onOpen={async () => {}}
      onFocus={() => {}}
      onClose={async () => {}}
      liveIds={() => []}
      runs={{}}
      onRename={() => {}}
      onError={() => {}}
      adder={{ add: () => {}, close: () => {}, at: null } as never}
    />
  );
}

const project = () => document.querySelector(".wsrow") as HTMLElement;
const session = () => document.querySelector(`[data-target="${SESSION}"]`) as HTMLElement;
const branch = () => document.querySelector(".ws-children") as HTMLElement;
const kept = () => document.querySelector(`[data-kids="${SESSION}"]`) as HTMLElement;

// A fold used to take the branch out of the page, so the open and the shut
// state were two different pages rather than one page in two states.
it("keeps a folded project's conversations in the page, so the fold can be animated", () => {
  render(<Tree />);
  expect(branch().hasAttribute("data-open")).toBe(true);
  expect(branch().hasAttribute("inert")).toBe(false);
  expect(project().getAttribute("aria-expanded")).toBe("true");

  fireEvent.click(project());

  expect(project().getAttribute("aria-expanded")).toBe("false");
  expect(branch().hasAttribute("data-open")).toBe(false);
  expect(session()).toBeTruthy();
  expect(branch().hasAttribute("inert")).toBe(true);
});

it("keeps a folded branch out of the keyboard walk", () => {
  render(<Tree />);
  fireEvent.click(project());
  expect(screen.queryAllByRole("treeitem")).toHaveLength(1);
});

// A keyboard that stood on a row the fold hid would otherwise be left with
// nothing under it.
it("puts the focus back on the row that folded when the branch it stood in closes", () => {
  render(<Tree />);
  session().focus();
  expect(document.activeElement).toBe(session());

  fireEvent.click(project());

  expect(document.activeElement).toBe(project());
});

// The heading's fold-everything hands the same state to every project, so the
// branches fold the same way one at a time.
it("folds every project at once the same way it folds one", () => {
  render(<Tree folded={["/w"]} />);
  expect(project().getAttribute("aria-expanded")).toBe("false");
  expect(branch().hasAttribute("data-open")).toBe(false);
  expect(session()).toBeTruthy();
});

it("keeps an earlier version in the page under its conversation, folded away", async () => {
  render(<Tree />);
  expect(document.querySelector(`[data-target="${VERSION}"]`)).toBeTruthy();
  expect(kept().hasAttribute("data-open")).toBe(false);

  fireEvent.contextMenu(session());
  await userEvent.click(await screen.findByRole("menuitem", { name: /早先版本（\d+）/ }));

  expect(kept().hasAttribute("data-open")).toBe(true);
});
