// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { App } from "./App";
import { MockHub } from "../port/mock_hub";

afterEach(() => { cleanup(); localStorage.clear(); });

function setup() {
  const hub = new MockHub();
  const portFor = hub.portFor.bind(hub);
  hub.portFor = (runtime) => {
    const port = portFor(runtime);
    port.providerSetup = async () => null;
    port.welcomeSeen = async () => true;
    return port;
  };
  hub.remoteHosts = async () => [];
  const ordinary = hub.tree.bind(hub);
  const root = "~/projects/my-website";
  const path = "/sessions/newest.jsonl";
  hub.tree = async (window) => window?.order === "recent"
    ? [{ root, name: "my-website", recentOffset: window.offset ?? 0, remaining: 0, sessions: [
      { path, name: "newest", title: "Newest conversation", lastActiveAt: 9000 },
      { path: "/sessions/older.jsonl", name: "older", title: "Older conversation", lastActiveAt: 1000 },
    ] }]
    : ordinary(window);
  return { hub, root, path };
}

it("switches between project and recent tabs, showing recent sessions as an inline list and not a dialog", async () => {
  const { hub, root, path } = setup();
  render(<App hub={hub} />);
  await screen.findByRole("treeitem", { name: /my-website/ });

  const projectTab = screen.getByRole("button", { name: "项目" });
  const recentTab = screen.getByRole("button", { name: "最近的会话" });
  expect(projectTab.getAttribute("aria-pressed")).toBe("true");
  expect(recentTab.getAttribute("aria-pressed")).toBe("false");

  await userEvent.click(recentTab);
  await waitFor(() => expect(recentTab.getAttribute("aria-pressed")).toBe("true"));
  expect(projectTab.getAttribute("aria-pressed")).toBe("false");
  expect(screen.queryByRole("dialog", { name: "最近的会话" })).toBeNull();
  expect(screen.queryByRole("searchbox", { name: "搜索最近会话 / 项目" })).toBeNull();

  // Inline rows are clickable, ordered by last activity, newest first.
  expect(await screen.findByRole("button", { name: "Newest conversation · my-website" })).toBeTruthy();
  const rows = screen.getAllByRole("button", { name: /· my-website$/ });
  expect(rows[0].getAttribute("aria-label")).toBe("Newest conversation · my-website");
  expect(rows[1].getAttribute("aria-label")).toBe("Older conversation · my-website");

  const open = vi.spyOn(hub, "open");
  await userEvent.click(rows[0]);
  await waitFor(() => expect(open).toHaveBeenCalledWith(expect.objectContaining({ root, sessionPath: path })));
  // Opening a conversation keeps the recent tab in view so several can be
  // opened back to back without re-entering it each time.
  expect(recentTab.getAttribute("aria-pressed")).toBe("true");
  expect(projectTab.getAttribute("aria-pressed")).toBe("false");
  // Rows stay mounted, so the next one can be clicked without a tab switch.
  expect(screen.getAllByRole("button", { name: /· my-website$/ }).length).toBe(2);
  await userEvent.click(screen.getByRole("button", { name: "Older conversation · my-website" }));
  await waitFor(() => expect(open).toHaveBeenCalledWith(expect.objectContaining({ sessionPath: "/sessions/older.jsonl" })));
  expect(recentTab.getAttribute("aria-pressed")).toBe("true");
});
