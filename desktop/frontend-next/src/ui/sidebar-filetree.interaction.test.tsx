// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { Sidebar } from "./Sidebar";
import { WorkbenchPanel } from "./WorkbenchPanel";
import { Composer } from "./Composer";
import { resetSidebarFileTree } from "./ProjectsHeader";
import { resetOpenedFoldersForTest } from "./sidebar_filetree";
import { install as installDrops } from "./filedrop";
import { MockHub } from "../port/mock_hub";
import type { AgentPort } from "../port/port";
import type { RuntimeView, TreeWorkspace } from "../port/hub";
import { NO_PAGING } from "./treewindow";

beforeEach(() => { installDrops(); resetSidebarFileTree(); resetOpenedFoldersForTest(); localStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); resetSidebarFileTree(); resetOpenedFoldersForTest(); });

const alpha: TreeWorkspace = {
  root: "/work/alpha", name: "alpha", remembered: true, extraRoots: ["/work/alpha-extra"],
  sessions: [{ path: "/work/alpha/a.jsonl", name: "a", title: "first" }],
};
const beta: TreeWorkspace = {
  root: "/work/beta", name: "beta", remembered: true,
  sessions: [{ path: "/work/beta/b.jsonl", name: "b", title: "second" }],
};
const runtimes: RuntimeView[] = [
  { id: "r1", base: "", root: alpha.root, name: "alpha", sessionPath: alpha.sessions[0].path },
  { id: "r2", base: "/rt/r2", root: "/work/alpha-extra", name: "alpha-extra" },
];

function transfer() {
  const data = new Map<string, string>();
  return {
    files: [], items: [], effectAllowed: "uninitialized", dropEffect: "none",
    get types() { return [...data.keys()]; },
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? "",
  };
}

function listing(defaultRoot: string): AgentPort["workspaceFiles"] {
  // The port resolves the requested root per call (the machine port is only
  // settings), so a local runtime's port can also list another project's tree.
  return async (path = "", _query = "", _hidden = false, root = defaultRoot) => {
    const at = root || defaultRoot;
    if (at === alpha.root) return path === ""
      ? { files: ["README.md", "docs/guide.md"], directories: ["docs"] }
      : path === "docs" ? { files: ["docs/guide.md"], directories: [] } : { files: [], directories: [] };
    if (at === "/work/alpha-extra") return { files: ["extra.txt"], directories: [] };
    return { files: ["beta-main.txt"], directories: [] };
  };
}

function draw(opts: { onView?: (view: string) => void; workbench?: boolean; tree?: TreeWorkspace[] } = {}) {
  const hub = new MockHub();
  const onView = opts.onView ?? vi.fn();
  for (const rt of runtimes) {
    const port = hub.portFor(rt);
    vi.spyOn(port, "workspaceFiles").mockImplementation(listing(rt.root));
  }
  const machine = hub.machinePort();
  vi.spyOn(machine, "workspaceFiles").mockImplementation(listing("/work/beta"));
  const dropRefs = vi.spyOn(machine, "dropRefs").mockImplementation(async (paths) => paths.map((path) => ({ path, ref: `@${path}` })));
  const submit = vi.fn(async () => true);
  const tree = opts.tree ?? [alpha, beta];
  function Harness() {
    return <>
      <Sidebar hub={hub} collapsed={false} navShown tree={tree} treeRead runtimes={runtimes} runs={{}}
        active="r1" activeWorkspace={alpha} liveIds={() => []} pinned={new Set()} onPin={vi.fn()}
        remotes={null} remoteTrees={{}} reloadRemotes={async () => {}} reloadRemoteTrees={async () => {}}
        readRemoteTree={async () => {}} reloadTree={async () => {}} paging={NO_PAGING}
        adder={{ busy: false, add: vi.fn(), addPath: vi.fn(), dialog: null } as never}
        onOpen={async () => {}} onOpenRemote={async () => {}} onFocusPane={vi.fn()} onClosePanes={async () => {}}
        onPause={vi.fn()} onArchive={async () => {}} onRename={vi.fn()} onCollapse={vi.fn()}
        wallet="" onSettings={vi.fn()} onFiles={vi.fn()} onView={onView as never}
        onFeedback={vi.fn()} feedbackUnread={0} onFind={vi.fn()} onError={vi.fn()} />
      {opts.workbench && <WorkbenchPanel port={machine} tabs={[]} manual={false} shown scheme="light"
        workspaceRoot={alpha.root} changes={[]} onCloseManual={vi.fn()} onSurfaces={vi.fn()} onExternal={vi.fn()} />}
      <Composer port={machine} status={null} running={false} onSubmit={submit} onChanged={vi.fn()} onError={vi.fn()} />
    </>;
  }
  render(<Harness />);
  return { hub, machine, onView, dropRefs, submit };
}

const filesTab = () => document.querySelector<HTMLElement>('.projects-tabs [data-action="session.view"][data-value="files"]')!;
const rail = () => within(document.querySelector<HTMLElement>(".sidebar-filetree")!);
const railFile = (name: string) => rail().getByRole("button", { name });

it("adds a third tab and swaps the header icons and filter by tab", async () => {
  draw();
  const tab = filesTab();
  expect(tab.getAttribute("aria-pressed")).toBe("false");
  expect(document.querySelector(".session-filter")).toBeTruthy();
  expect(screen.getByRole("button", { name: "收起所有项目" })).toBeTruthy();

  await userEvent.click(tab);
  expect(tab.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("button", { name: "项目" }).getAttribute("aria-pressed")).toBe("false");
  expect(document.querySelector(".session-filter")).toBeNull();
  expect(screen.getByRole("button", { name: "收起文件树" })).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "最近的会话" }));
  expect(screen.queryByRole("button", { name: "收起文件树" })).toBeNull();
  expect(screen.queryByRole("button", { name: "收起所有项目" })).toBeNull();
});

it("asks for each project's tree with that project's root, not the session's", async () => {
  const { hub } = draw();
  const alphaPort = hub.portFor(runtimes[0]);
  await userEvent.click(filesTab());
  // Alpha's pane port lists its own root.
  await waitFor(() => expect(alphaPort.workspaceFiles).toHaveBeenCalled());
  const alphaCall = (alphaPort.workspaceFiles as ReturnType<typeof vi.fn>).mock.calls[0];
  expect(alphaCall[3]).toBe(alpha.root);
  // Beta has no pane and stays folded until opened; its tree is then read
  // through a local runtime's port with beta's own root.
  await userEvent.click(rail().getByRole("treeitem", { name: /beta/ }));
  await waitFor(() => expect(railFile("beta-main.txt")).toBeTruthy());
  expect((alphaPort.workspaceFiles as ReturnType<typeof vi.fn>).mock.calls
    .some((call) => call[3] === beta.root)).toBe(true);
});

it("renders only the outer layer until a folder is opened, and keeps other projects lazy", async () => {
  draw();
  await userEvent.click(filesTab());
  await waitFor(() => expect(railFile("README.md")).toBeTruthy());
  // Only the outer layer: the top folder is shown, but its children wait for
  // the click that needs them. Nothing deeper is fetched up front.
  expect(rail().getByRole("button", { name: "docs" })).toBeTruthy();
  expect(rail().queryByRole("button", { name: "guide.md" })).toBeNull();
  expect(rail().getByText("alpha（主）")).toBeTruthy();
  expect(rail().getByText("alpha（辅）")).toBeTruthy();
  expect(railFile("extra.txt")).toBeTruthy();
  expect(rail().queryByRole("button", { name: "beta-main.txt" })).toBeNull();

  await userEvent.click(rail().getByRole("button", { name: "docs" }));
  await waitFor(() => expect(railFile("guide.md")).toBeTruthy());

  await userEvent.click(rail().getByRole("treeitem", { name: /beta/ }));
  await waitFor(() => expect(railFile("beta-main.txt")).toBeTruthy());
});

it("turns one chevron for folder expand and fold instead of swapping icons", async () => {
  draw();
  await userEvent.click(filesTab());
  const docs = await waitFor(() => rail().getByRole("button", { name: "docs" }));
  expect(docs.getAttribute("aria-expanded")).toBe("false");
  const before = docs.querySelector(".tree-chevron");
  expect(before).toBeTruthy();
  await userEvent.click(docs);
  await waitFor(() => expect(rail().getByRole("button", { name: "docs" }).getAttribute("aria-expanded")).toBe("true"));
  // Same chevron element stays; CSS rotates it via aria-expanded, so the
  // toggle has a transition rather than a jump between two different icons.
  expect(rail().getByRole("button", { name: "docs" }).querySelector(".tree-chevron")).toBeTruthy();
  expect(rail().queryByRole("button", { name: "down" })).toBeNull();
});

it("folds a folder immediately on a second click, without another update", async () => {
  draw();
  await userEvent.click(filesTab());
  const docs = await waitFor(() => rail().getByRole("button", { name: "docs" }));
  await userEvent.click(docs);
  await waitFor(() => expect(railFile("guide.md")).toBeTruthy());
  // The second click must hide the children now. A version based on the
  // number of open roots never changed here, so the row stayed on screen
  // until some unrelated repaint — the reader saw a dead collapse button.
  await userEvent.click(rail().getByRole("button", { name: "docs" }));
  expect(rail().queryByRole("button", { name: "guide.md" })).toBeNull();
  expect(rail().getByRole("button", { name: "docs" }).getAttribute("aria-expanded")).toBe("false");
});

// Which folders were opened survives a tab switch within the page, so a
// reader can leave the file tree and come back to it where they left it.
it("keeps a folder the reader opened across a tab switch", async () => {
  draw();
  await userEvent.click(filesTab());
  await waitFor(() => expect(rail().getByRole("button", { name: "docs" })).toBeTruthy());
  await userEvent.click(rail().getByRole("button", { name: "docs" }));
  await waitFor(() => expect(railFile("guide.md")).toBeTruthy());

  const projectsTab = document.querySelector<HTMLElement>('.projects-tabs [data-action="session.view"][data-value="projects"]')!;
  await userEvent.click(projectsTab);
  await userEvent.click(filesTab());
  await waitFor(() => expect(rail().getByRole("button", { name: "docs" })).toBeTruthy());
  expect(railFile("guide.md")).toBeTruthy();
});

// A root name is only meaningful when one project spans several roots. With
// a single root the project's own title already names it, so the extra row is
// a duplicate; when there are several, each name sits under the project as a
// child so the hierarchy reads.
it("names roots only when a project has more than one, as children", async () => {
  const { machine } = draw();
  await userEvent.click(filesTab());
  await waitFor(() => expect(railFile("README.md")).toBeTruthy());

  const alpha = document.querySelector<HTMLElement>(".sidebar-files-node[data-multi-root]");
  expect(alpha).not.toBeNull();
  expect(alpha!.querySelectorAll(".sidebar-file-root-head")).toHaveLength(2);

  const beta = document.querySelectorAll<HTMLElement>(".sidebar-files-node")[1]!;
  expect(beta.hasAttribute("data-multi-root")).toBe(false);
  await userEvent.click(rail().getByRole("treeitem", { name: /beta/ }));
  await waitFor(() => expect(railFile("beta-main.txt")).toBeTruthy());
  expect(beta.querySelectorAll(".sidebar-file-root-head")).toHaveLength(0);
  void machine;
});

it("drags a sidebar file row into the composer as a reference", async () => {
  const { dropRefs } = draw();
  await userEvent.click(filesTab());
  const row = await waitFor(() => railFile("README.md"));
  const data = transfer();
  fireEvent.dragStart(row, { dataTransfer: data });
  expect(data.getData("application/x-reasonix-path")).toBe("/work/alpha/README.md");
  const box = screen.getByRole("combobox", { name: "任务输入" });
  fireEvent.dragOver(box, { dataTransfer: data });
  fireEvent.drop(box, { dataTransfer: data });
  await waitFor(() => expect(dropRefs).toHaveBeenCalledWith(["/work/alpha/README.md"]));
  expect(await screen.findByRole("button", { name: "移除 README.md" })).toBeTruthy();
});

it("drags a file from another project into this turn as an absolute reference", async () => {
  const { dropRefs } = draw();
  await userEvent.click(filesTab());
  await userEvent.click(rail().getByRole("treeitem", { name: /beta/ }));
  const row = await waitFor(() => railFile("beta-main.txt"));
  const data = transfer();
  fireEvent.dragStart(row, { dataTransfer: data });
  // The drop carries beta's path, not a path copied into alpha's workspace.
  expect(data.getData("application/x-reasonix-path")).toBe("/work/beta/beta-main.txt");
  const box = screen.getByRole("combobox", { name: "任务输入" });
  fireEvent.dragOver(box, { dataTransfer: data });
  fireEvent.drop(box, { dataTransfer: data });
  await waitFor(() => expect(dropRefs).toHaveBeenCalledWith(["/work/beta/beta-main.txt"]));
});

it("opens a clicked file in the workbench instead of injecting it into the composer", async () => {
  const { onView, machine } = draw({ workbench: true });
  const diff = vi.spyOn(machine, "changeDiff").mockResolvedValue({ path: "README.md", diff: "", truncated: false });
  // The kernel answers a relative name and records that name on the file —
  // while the rail's tab still carries the absolute disk path.
  vi.spyOn(machine, "workspaceFile").mockResolvedValue({
    path: "README.md", content: "# Rail opened me\n\n![logo](docs/pic.svg)", revision: "r1", observedVersion: "v1",
  } as never);
  await userEvent.click(filesTab());
  await userEvent.click(await waitFor(() => railFile("README.md")));
  expect(onView).toHaveBeenCalledWith("browser");
  await waitFor(() => expect(screen.getByRole("tab", { name: "README.md" })).toBeTruthy());
  expect(document.querySelector('.workbench-tab[data-key="file:/work/alpha/README.md"]')).toBeTruthy();
  // Both the file read and the diff must use workspace-relative names.
  await waitFor(() => expect(diff).toHaveBeenCalled());
  expect(diff.mock.calls[0][0]).toBe("README.md");
  // And the markdown must actually render: the file record's relative path
  // has to match the view's reference, or the pane stays blank with no error.
  await waitFor(() => expect(screen.getByText("Rail opened me")).toBeTruthy());
  // A relative image in that document resolves against its workspace-relative
  // path, not the absolute disk path — otherwise it becomes
  // <root>/Users/.../docs/pic.svg and 404s.
  const img = document.querySelector(".workbench-read img") as HTMLImageElement | null;
  expect(img).toBeTruthy();
  expect(img!.getAttribute("src")).toContain("docs/pic.svg");
  expect(img!.getAttribute("src")!).not.toContain("Users%2F");
});

it("closes the workbench tree when a sidebar tree opens, but a manual pick still works", async () => {
  draw({ workbench: true });
  fireEvent.click(document.querySelector<HTMLElement>(".workbench-files")!);
  await waitFor(() => expect(document.querySelector(".workbench-files")?.hasAttribute("data-files-open")).toBe(true));
  await userEvent.click(filesTab());
  // Opening the rail tree steps the workbench tree aside without hijacking
  // the reader's chosen view: the file tab is no longer marked open and the
  // explorer view stays on "files".
  await waitFor(() => expect(document.querySelector(".workbench-files")?.hasAttribute("data-files-open")).toBe(false));
  expect(document.querySelector('[data-explorer-view="files"]')?.getAttribute("aria-pressed")).toBe("true");
  await userEvent.click(document.querySelector<HTMLElement>(".workbench-files")!);
  await waitFor(() => expect(document.querySelector(".workbench-files")?.hasAttribute("data-files-open")).toBe(true));
});

it("creates a file by typing its name and suffix in the files tab", async () => {
  draw();
  await userEvent.click(filesTab());
  await userEvent.click(screen.getByRole("button", { name: "新增文件" }));
  const input = await screen.findByRole("textbox", { name: "文件名" });
  await userEvent.type(input, "notes.md");
  expect(screen.getByText(/Markdown/)).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "创建文件" }));
  await waitFor(() => expect(railFile("notes.md")).toBeTruthy());
});

it("opens a granted extra-root file through its keyed read-only path", async () => {
  const { onView, machine } = draw({ workbench: true });
  const file = vi.spyOn(machine, "workspaceFile").mockResolvedValue({
    path: "extra.txt", content: "extra body", revision: "r2", observedVersion: "v2",
  } as never);
  await userEvent.click(filesTab());
  await userEvent.click(await waitFor(() => railFile("extra.txt")));
  expect(onView).toHaveBeenCalledWith("browser");
  await waitFor(() => expect(file).toHaveBeenCalledWith("extra.txt", "/work/alpha-extra"));
  expect(document.querySelector('.workbench-tab[data-key="file:.granted-file/%2Fwork%2Falpha-extra/extra.txt"]')).toBeTruthy();
  expect(document.querySelector(".workbench-error")).toBeNull();
});
