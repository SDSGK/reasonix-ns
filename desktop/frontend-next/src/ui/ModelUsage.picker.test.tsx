// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import type { ModelEntry, RoleAssignments } from "../port/port";
import { ModelUsage } from "./ModelUsage";

afterEach(cleanup);

const ALIAS = "MiniMax M3.1 Flash 超长模型名称";
const MODELS: ModelEntry[] = [
  { ref: "M3.1-Flash/MiniMax-M3.1-Flash", provider: "minimax", vendor: "api.minimax.example", model: "MiniMax-M3.1-Flash", modelAlias: ALIAS, kind: "openai" },
  { ref: "deepseek/deepseek-chat", provider: "deepseek", vendor: "api.deepseek.com", model: "deepseek-chat", modelShort: "deepseek-chat", kind: "openai" },
];
const ROLES: RoleAssignments = { web_search: "", roles: [
  { key: "planner", model: "", answers: "chat" },
  { key: "subagent", model: "", answers: "chat" },
  { key: "vision", model: "", answers: "chat" },
  { key: "guardian", model: "", answers: "chat" },
  { key: "decision", model: "", answers: "decision" },
  { key: "title", model: "", answers: "chat" },
], efforts: {} };

function draw(models: ModelEntry[] = MODELS, roles: RoleAssignments = ROLES, onEffort = vi.fn()) {
  const onMain = vi.fn();
  const onRole = vi.fn();
  render(<ModelUsage models={models} roles={roles} main={models[0]?.ref} busy="" protocol={{}} onMain={onMain} onRole={onRole} onEffort={onEffort} />);
  return { onMain, onRole, onEffort };
}

const trigger = () => screen.getByRole("button", { name: /^默认模型 ·/ });
const openMenu = () => document.querySelector<HTMLElement>(".usage-menu:not([hidden])");
const rows = () => [...(openMenu()?.querySelectorAll<HTMLElement>("button.mi") ?? [])];
const heads = () => [...(openMenu()?.querySelectorAll<HTMLElement>(".mi.head .lb") ?? [])].map((n) => n.textContent);

it("keeps a long model name on one line and offers the whole of it on hover", () => {
  draw();
  const button = trigger();
  const name = button.querySelector(".usage-picker-name") as HTMLElement;
  expect(name.textContent).toBe(ALIAS);
  expect(button.getAttribute("title")).toContain(ALIAS);
});

it("shows the display name over the identifier, on the trigger and in the list", () => {
  draw();
  const button = trigger();
  expect(button.querySelector(".usage-picker-name")?.textContent).toBe(ALIAS);
  expect(button.querySelector(".usage-picker-ref")?.textContent).toBe("M3.1-Flash/MiniMax-M3.1-Flash");
  fireEvent.click(button);
  const row = document.querySelector<HTMLElement>('.usage-menu button.mi[data-value="M3.1-Flash/MiniMax-M3.1-Flash"]')!;
  expect(within(row).getByText(ALIAS)).toBeTruthy();
  expect(within(row).getByText("M3.1-Flash/MiniMax-M3.1-Flash")).toBeTruthy();
});

it("names the service every group of models belongs to", () => {
  draw();
  fireEvent.click(trigger());
  expect(heads()).toEqual(["minimax", "deepseek"]);
});

it("keeps the action the row answers to on the control and on every choice", () => {
  draw();
  expect(trigger().getAttribute("data-action")).toBe("model.select");
  fireEvent.click(trigger());
  expect(rows().map((row) => row.getAttribute("data-action"))).toEqual(["model.select", "model.select"]);
  expect(rows().map((row) => row.getAttribute("data-value"))).toEqual(["M3.1-Flash/MiniMax-M3.1-Flash", "deepseek/deepseek-chat"]);
});

it("opens, walks the rows, takes one with the keyboard and closes on Escape", async () => {
  const { onMain } = draw();
  const button = trigger();
  await userEvent.click(button);
  expect(openMenu()).toBeTruthy();
  await userEvent.keyboard("{ArrowDown}");
  expect(document.activeElement).toBe(rows()[0]);
  await userEvent.keyboard("{ArrowDown}");
  expect(document.activeElement).toBe(rows()[1]);
  await userEvent.keyboard("{Enter}");
  expect(onMain).toHaveBeenCalledWith("deepseek/deepseek-chat");
  expect(openMenu()).toBeNull();
  await userEvent.click(button);
  expect(openMenu()).toBeTruthy();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(openMenu()).toBeNull();
});

it("draws the effort levels in the same control as the model", async () => {
  const models = MODELS.map((m) => ({ ...m, efforts: ["auto", "high", "max"] }));
  const { onEffort } = draw(models);
  const effort = screen.getByRole("button", { name: /默认模型的思考强度/ });
  expect(effort.getAttribute("data-action")).toBe("reasoning.effort");
  await userEvent.click(effort);
  expect(rows().map((row) => row.dataset.value)).toEqual(["auto", "high", "max"]);
  await userEvent.click(rows()[2]);
  expect(onEffort).toHaveBeenCalledWith("max");
});
