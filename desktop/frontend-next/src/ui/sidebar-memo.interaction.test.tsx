// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "./testkit";

// Record the exact props Sidebar hands to Workspaces. A non-memo'd recorder is
// called on every Sidebar render, so two calls with identical prop identities
// prove memo will skip the tree; a changed identity proves a real update still
// reaches it.
const seen = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }));
vi.mock("./Workspaces", () => ({
  Workspaces: (props: Record<string, unknown>) => { seen.props.push(props); return null; },
}));

import { Sidebar } from "./Sidebar";
import { MockHub } from "../port/mock_hub";
import { NO_PAGING } from "./treewindow";

beforeEach(() => { localStorage.clear(); seen.props.length = 0; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

function props() {
  const noop = vi.fn();
  return {
    hub: new MockHub(),
    collapsed: false,
    navShown: true,
    treeRead: true,
    tree: [{ root: "/work/alpha", name: "alpha", remembered: true,
      sessions: [{ path: "/work/alpha/a.jsonl", name: "a", title: "first" }] }],
    answered: undefined,
    runtimes: [],
    runs: {},
    active: "",
    activeWorkspace: undefined,
    liveIds: () => [] as string[],
    pinned: new Set<string>(),
    onPin: noop,
    remotes: null,
    remoteTrees: {},
    reloadRemotes: async () => {},
    reloadRemoteTrees: async () => {},
    readRemoteTree: async () => {},
    reloadTree: async () => {},
    paging: NO_PAGING,
    adder: { busy: false, add: noop, addPath: noop } as never,
    opening: "",
    onOpen: async () => {},
    onOpenRemote: async () => {},
    onFocusPane: noop,
    onClosePanes: async () => {},
    onPause: noop,
    onArchive: async () => {},
    onRename: noop,
    onCollapse: noop,
    wallet: "",
    onSettings: noop,
    onFiles: noop,
    onView: noop,
    onFeedback: noop,
    feedbackUnread: 0,
    onFind: noop,
    onError: noop,
  };
}

// An opening/closing workbench re-renders the window with the same Sidebar
// props. Sidebar is now memo'd, so an unrelated re-render must not touch the
// project tree at all — not even enough to rebuild the props crossing into
// Workspaces. This is the strongest form of the guarantee.
it("skips the whole Sidebar when an unrelated re-render keeps its props", () => {
  const p = props();
  const view = render(<Sidebar {...p} />);
  expect(seen.props).toHaveLength(1);
  view.rerender(<Sidebar {...p} />);
  expect(seen.props).toHaveLength(1);
});

// When a real input does change, the tree re-renders — but every closure and
// object handed to Workspaces must keep its identity, or the memo inside the
// tree is defeated and the whole project list repaints on that one change.
it("keeps every Workspaces prop stable across a real re-render", () => {
  const p = props();
  const view = render(<Sidebar {...p} />);
  view.rerender(<Sidebar {...p} feedbackUnread={1} />);
  expect(seen.props).toHaveLength(2);
  const [first, second] = seen.props;
  for (const key of ["onToggleAll", "onFold", "hasOtherRows", "onPause", "adder", "children", "recentPane", "retry"]) {
    expect(second[key], key).toBe(first[key]);
  }
});

// Stabilising the closures must not freeze the tree: a genuinely new input
// still arrives, so memo has a reason to re-render when data changes.
it("passes a changed tree through to Workspaces", () => {
  const p = props();
  const view = render(<Sidebar {...p} />);
  const original = seen.props[0].tree;
  view.rerender(<Sidebar {...p} tree={[...p.tree, { root: "/work/beta", name: "beta", remembered: true, sessions: [] }]} />);
  expect(seen.props[1].tree).not.toBe(original);
});
