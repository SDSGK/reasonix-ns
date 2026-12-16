// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import { EnvironmentSettings } from "./EnvironmentSettings";
import { t } from "../i18n";
import type { AgentPort } from "../port/port";
import type { EnvironmentReport } from "../port/environment";

afterEach(() => cleanup());

const report: EnvironmentReport = {
  os: "linux/amd64",
  enabled: true,
  probes: ["node --version", "go version"],
  extraPaths: ["~/nvm/versions/node/*/bin"],
  runtimes: [
    { binary: "node", version: "v22.4.0", path: "/usr/local/bin/node", found: true, otherVersions: ["v12.22.1", "v16.19.1"] },
    { binary: "java", version: "openjdk 17", path: "/opt/jdks/17/bin/java", found: true, offPath: true },
    { binary: "deno", version: "", path: "", found: false, error: "not found" },
  ],
  prompt: "## Environment\n\n- node: v22.4.0",
};

function draw(over: Partial<AgentPort> = {}) {
  const port = {
    environment: vi.fn(async () => report),
    refreshEnvironment: vi.fn(async () => ({ ...report, runtimes: [...report.runtimes] })),
    ...over,
  } as unknown as AgentPort;
  return { port, view: render(<EnvironmentSettings port={port} />) };
}

it("shows the detected runtimes, versions, paths and off-PATH state boot reported", async () => {
  const { port } = draw();
  expect(await screen.findByText("node")).toBeTruthy();
  expect(screen.getByText("v22.4.0")).toBeTruthy();
  expect(screen.getByText("/usr/local/bin/node")).toBeTruthy();
  expect(screen.getByText(/v12\.22\.1, v16\.19\.1/)).toBeTruthy();
  expect(screen.getByText(t("settings.installed_not_on_path"))).toBeTruthy();
  expect(screen.getByText(t("settings.not_detected"))).toBeTruthy();
  expect(screen.getByText("~/nvm/versions/node/*/bin")).toBeTruthy();
  expect(port.environment).toHaveBeenCalledTimes(1);
});

it("re-probes on demand and refreshes the view", async () => {
  const refreshed = { ...report, runtimes: [{ binary: "node", version: "v24.0.0", path: "/usr/local/bin/node", found: true }] };
  const { port } = draw({ refreshEnvironment: vi.fn(async () => refreshed) } as Partial<AgentPort>);
  await screen.findByText("node");
  await userEvent.click(screen.getByRole("button", { name: t("settings.reprobe") }));
  await waitFor(() => expect(screen.getByText("v24.0.0")).toBeTruthy());
  expect(port.refreshEnvironment).toHaveBeenCalledTimes(1);
});

it("copies the exact prompt section to the clipboard", async () => {
  const write = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
  draw();
  await screen.findByText("node");
  await userEvent.click(screen.getByRole("button", { name: t("settings.copy_for_model") }));
  await waitFor(() => expect(write).toHaveBeenCalledWith(report.prompt));
});
