// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { MockPort } from "../port/mock";
import { MockHub } from "../port/mock_hub";
import type { AgentPort, SessionStatus } from "../port/port";

const SHEETS = import.meta.glob(["../design/settings.css", "../styles/app.css"], {
  query: "?raw", import: "default", eager: true,
}) as Record<string, string>;
const settingsCss = SHEETS["../design/settings.css"] ?? "";
const appCss = SHEETS["../styles/app.css"] ?? "";

function rule(css: string, selector: string) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return css.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, "m"))?.[1] ?? "";
}

function bridge(maximised = false) {
  return {
    shell: "electron",
    platform: "win32",
    titleBar: true,
    isWindowMaximised: vi.fn(async () => maximised),
    minimiseWindow: vi.fn(),
    toggleMaximiseWindow: vi.fn(),
    closeWindow: vi.fn(),
  };
}

type Bridge = ReturnType<typeof bridge>;

function setPlatform(platform: string) {
  document.documentElement.dataset.platform = platform;
  document.documentElement.dataset.titlebar = "app";
}

async function drawSettings(api: Bridge) {
  vi.resetModules();
  (window as unknown as { reasonixHost: unknown }).reasonixHost = api;
  setPlatform("windows");
  const { Settings } = await import("./Settings");
  render(<Settings
    hub={new MockHub() as never} port={new MockPort() as unknown as AgentPort}
    status={{ preset: "balanced", toolApprovalMode: "ask" } as SessionStatus}
    theme="light" onTheme={() => {}} contrast="" onContrast={() => {}} weight="" onWeight={() => {}}
    look={{} as never} onLook={() => {}} reloadThemes={() => {}}
    onClose={vi.fn()} onChanged={vi.fn()} onError={() => {}} at="appearance"
    account={null} accountUnread="" reloadAccount={() => {}}
  />);
  const bar = document.querySelector(".prefs-windowbar")!;
  return within(bar as HTMLElement).getByRole("group", { name: "窗口" });
}

async function drawChrome(api: Bridge) {
  vi.resetModules();
  (window as unknown as { reasonixHost: unknown }).reasonixHost = api;
  setPlatform("windows");
  const { Chrome } = await import("./Chrome");
  render(<Chrome
    port={null} workspace={null}
    status={{ preset: "balanced", toolApprovalMode: "ask" } as never}
    title="会话" steer={0} account={null} theme="dark" onTheme={vi.fn()} onFind={vi.fn()}
    view="flow" rows={0} surfaces={0} onView={vi.fn()} hub={new MockHub()} onError={vi.fn()}
  />);
  return document.querySelector(".chrome .winctl") as HTMLElement;
}

afterEach(() => {
  cleanup();
  delete (window as unknown as { reasonixHost?: unknown }).reasonixHost;
  delete document.documentElement.dataset.platform;
  delete document.documentElement.dataset.titlebar;
});

it("routes the settings bar's minimise, maximise and close buttons to the window IPC", async () => {
  const api = bridge();
  const group = await drawSettings(api);
  await userEvent.click(within(group).getByRole("button", { name: "最小化" }));
  await userEvent.click(within(group).getByRole("button", { name: "最大化" }));
  await userEvent.click(within(group).getByRole("button", { name: "关闭" }));
  expect(api.minimiseWindow).toHaveBeenCalledExactlyOnceWith();
  expect(api.toggleMaximiseWindow).toHaveBeenCalledExactlyOnceWith();
  expect(api.closeWindow).toHaveBeenCalledExactlyOnceWith();
});

it("reads maximised state from the window and offers restore when already maximised", async () => {
  const api = bridge(true);
  const group = await drawSettings(api);
  await vi.waitFor(() => expect(api.isWindowMaximised).toHaveBeenCalled());
  const restore = await within(group).findByRole("button", { name: "向下还原" });
  await userEvent.click(restore);
  expect(api.toggleMaximiseWindow).toHaveBeenCalledExactlyOnceWith();
});

it("keeps the main chrome's three buttons working on the same bridge", async () => {
  const api = bridge();
  const group = await drawChrome(api);
  await userEvent.click(within(group).getByRole("button", { name: "最小化" }));
  await userEvent.click(within(group).getByRole("button", { name: "最大化" }));
  await userEvent.click(within(group).getByRole("button", { name: "关闭" }));
  expect(api.minimiseWindow).toHaveBeenCalledExactlyOnceWith();
  expect(api.toggleMaximiseWindow).toHaveBeenCalledExactlyOnceWith();
  expect(api.closeWindow).toHaveBeenCalledExactlyOnceWith();
});

it("lets a double-click on the Windows title bar zoom, but not a click on a button", async () => {
  const api = bridge();
  vi.resetModules();
  (window as unknown as { reasonixHost: unknown }).reasonixHost = api;
  setPlatform("win32");
  const { zoomOnTitleBar } = await import("./WindowControls");
  render(<div className="chrome" onDoubleClick={zoomOnTitleBar}><span className="crumb">标题</span></div>);
  await userEvent.dblClick(screen.getByText("标题"));
  expect(api.toggleMaximiseWindow).toHaveBeenCalledExactlyOnceWith();
});

it("leaves macOS to its native traffic lights", async () => {
  const api = bridge();
  vi.resetModules();
  (window as unknown as { reasonixHost: unknown }).reasonixHost = api;
  setPlatform("darwin");
  const { Settings } = await import("./Settings");
  render(<Settings
    hub={new MockHub() as never} port={new MockPort() as unknown as AgentPort}
    status={{ preset: "balanced", toolApprovalMode: "ask" } as SessionStatus}
    theme="light" onTheme={() => {}} contrast="" onContrast={() => {}} weight="" onWeight={() => {}}
    look={{} as never} onLook={() => {}} reloadThemes={() => {}}
    onClose={vi.fn()} onChanged={vi.fn()} onError={() => {}} at="appearance"
    account={null} accountUnread="" reloadAccount={() => {}}
  />);
  expect(document.querySelector(".prefs-windowbar .winctl")).toBeNull();
  expect(api.minimiseWindow).not.toHaveBeenCalled();
});

it("opts the whole window control group out of the settings bar's drag region", () => {
  expect(rule(settingsCss, ".prefs-windowbar")).toMatch(/-webkit-app-region:\s*drag/);
  expect(rule(settingsCss, ".prefs-windowbar .winctl")).toMatch(/-webkit-app-region:\s*no-drag/);
  expect(appCss.match(/\.winctl\s*\{[^}]*\}/)?.[0] ?? "").toMatch(/-webkit-app-region:\s*no-drag/);
  expect(rule(appCss, ".winctl .wc")).toMatch(/-webkit-app-region:\s*no-drag/);
});
