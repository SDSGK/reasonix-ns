// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "./testkit";
import { MockPort } from "../port/mock";
import type { TerminalInfo } from "../port/terminal";
import { quickCommands } from "./projectQuickCommands";
import { WorkbenchQuickCommands } from "./WorkbenchQuickCommands";

const terminal: TerminalInfo = {
  id: "t1", name: "zsh", shell: "/bin/zsh", dir: "/p", cols: 80, rows: 24,
  running: true, busy: false, created: "now",
};

beforeEach(() => {
  localStorage.clear();
  for (const root of Object.keys(quickCommands.all())) quickCommands.save(root, []);
});
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); });

function draw(root = "/proj/a") {
  const port = new MockPort();
  const openTerminal = vi.fn(async () => terminal);
  const focusTerminal = vi.fn();
  const user = userEvent.setup();
  const view = render(<WorkbenchQuickCommands root={root}
    port={port} terminals={[terminal]} openTerminal={openTerminal} focusTerminal={focusTerminal} onError={vi.fn()} />);
  return { ...view, user, port, openTerminal, focusTerminal };
}

async function addCommand(user: ReturnType<typeof userEvent.setup>, name: string, steps: string[]) {
  await user.click(document.querySelector<HTMLButtonElement>('[data-action="workbench.quick-command.add"]')!);
  await user.type(document.querySelector<HTMLInputElement>('[data-action="workbench.quick-command.name"]')!, name);
  const stepInputs = () => document.querySelectorAll<HTMLInputElement>('[data-action="workbench.quick-command.step"]');
  // The editor starts with one blank step.
  await user.type(stepInputs()[0]!, steps[0]!);
  for (const extra of steps.slice(1)) {
    await user.click(document.querySelector<HTMLButtonElement>('[data-action="workbench.quick-command.step-add"]')!);
    await user.type(stepInputs()[stepInputs().length - 1]!, extra);
  }
  await user.click(document.querySelector<HTMLButtonElement>('[data-action="workbench.quick-command.save"]')!);
}

it("adds a command with ordered steps and lists it", async () => {
  const { user } = draw();
  await addCommand(user, "start project", ["npm run serve:dev", "open http://localhost:5173"]);
  await waitFor(() => expect(screen.getByText("start project")).toBeTruthy());
  const steps = document.querySelectorAll(".quick-command-steps li code");
  expect([...steps].map((s) => s.textContent)).toEqual(["npm run serve:dev", "open http://localhost:5173"]);
  expect(quickCommands.of("/proj/a")).toHaveLength(1);
});

it("keeps commands scoped to the project root", async () => {
  const { user } = draw("/proj/a");
  await addCommand(user, "only A", ["echo a"]);
  expect(quickCommands.of("/proj/a")).toHaveLength(1);
  expect(quickCommands.of("/proj/b")).toHaveLength(0);
});

it("runs the steps in order and shows finished state", async () => {
  const { user, port } = draw();
  await addCommand(user, "publish", ["echo one", "echo two"]);
  const input = vi.spyOn(port, "terminalInput").mockResolvedValue();
  await user.click(document.querySelector<HTMLButtonElement>('[data-action="workbench.quick-command.start"]')!);
  await waitFor(() => expect(input).toHaveBeenCalledTimes(2), { timeout: 3000 });
  expect(input.mock.calls[0][1]).toBe("echo one;\r");
  expect(input.mock.calls[1][1]).toBe("echo two;\r");
  await waitFor(() => expect(screen.getByText("执行完成")).toBeTruthy(), { timeout: 3000 });
});

it("edits and deletes a command", async () => {
  const { user } = draw();
  await addCommand(user, "old", ["echo old"]);
  await user.click(document.querySelector<HTMLButtonElement>('[data-action="workbench.quick-command.edit"]')!);
  const name = document.querySelector<HTMLInputElement>('[data-action="workbench.quick-command.name"]')!;
  await user.clear(name);
  await user.type(name, "renamed");
  await user.click(document.querySelector<HTMLButtonElement>('[data-action="workbench.quick-command.save"]')!);
  expect(screen.getByText("renamed")).toBeTruthy();
  await user.click(document.querySelector<HTMLButtonElement>('[data-action="workbench.quick-command.delete"]')!);
  await waitFor(() => expect(quickCommands.of("/proj/a")).toHaveLength(0));
});
