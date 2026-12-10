// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "./testkit";
import type { ModelEntry, RoleAssignments } from "../port/port";
import { ModelUsage } from "./ModelUsage";
import { writeProviderOrder } from "../state/providerorder";
import { accountKey } from "./vendors";

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const MODELS: ModelEntry[] = [
  { ref: "deepseek/deepseek-flash", provider: "deepseek", vendor: "api.deepseek.com", model: "deepseek-flash", kind: "anthropic", vision: true, contextWindow: 1_000_000 },
  { ref: "deepseek/deepseek-pro", provider: "deepseek", vendor: "api.deepseek.com", model: "deepseek-pro", kind: "anthropic" },
];
const ROLES: RoleAssignments = { web_search: "", roles: [
  { key: "planner", model: "", answers: "chat" },
  { key: "subagent", model: "deepseek/deepseek-pro", answers: "chat" },
  { key: "vision", model: "", answers: "chat" },
  { key: "guardian", model: "", answers: "chat" },
  { key: "decision", model: "", answers: "decision" },
  { key: "title", model: "", answers: "chat" },
], efforts: {} };

// The kernel owns the roles; a test changes what one of them names.
const withRole = (base: RoleAssignments, key: string, model: string): RoleAssignments => ({
  ...base,
  roles: base.roles.map((r) => (r.key === key ? { ...r, model } : r)),
});

function draw() {
  const onMain = vi.fn();
  const onRole = vi.fn();
  render(<ModelUsage models={MODELS} roles={ROLES} main="deepseek/deepseek-flash" busy="" protocol={{}} onMain={onMain} onRole={onRole} />);
  return { onMain, onRole };
}

const row = (name: string) => screen.getByText(name).closest("[role=row]") as HTMLElement;
const field = (name: string) => screen.getByRole("button", { name: new RegExp("^" + name + " ·") });
const openMenu = () => document.querySelector(".usage-menu:not([hidden])");
const menuRows = () => [...(openMenu()?.querySelectorAll<HTMLElement>("button.mi") ?? [])];
const heads = () => [...(openMenu()?.querySelectorAll<HTMLElement>(".mi.head .lb") ?? [])].map((n) => n.textContent);

it("names each use, the model doing it, and the service it goes through", () => {
  draw();
  const main = field("默认模型");
  expect(main.querySelector(".usage-picker-name")?.textContent).toBe("deepseek-flash");
  expect(main.querySelector(".usage-picker-ref")?.textContent).toBe("deepseek/deepseek-flash");
  expect(row("默认模型").textContent).toContain("读图 · 上下文 1M");
  expect(row("计划").textContent).toContain("随主模型");
  expect(field("子代理").querySelector(".usage-picker-ref")?.textContent).toBe("deepseek/deepseek-pro");
});

it("says decision has no source instead of offering the chat models", () => {
  draw();
  const decision = screen.getByLabelText("决策 · 尚无可用来源");
  expect(decision.getAttribute("aria-disabled")).toBe("true");
  expect(decision.textContent).toBe("尚无可用来源");
});

it("writes the row that changed", async () => {
  const { onMain, onRole } = draw();
  await userEvent.click(field("看图"));
  await userEvent.click(menuRows().find((r) => r.dataset.value === "deepseek/deepseek-flash")!);
  expect(onRole).toHaveBeenCalledWith("vision", "deepseek/deepseek-flash", "auto");
  await userEvent.click(field("默认模型"));
  await userEvent.click(menuRows().find((r) => r.dataset.value === "deepseek/deepseek-pro")!);
  expect(onMain).toHaveBeenCalledWith("deepseek/deepseek-pro");
});

it("lists services in the saved order without reordering models within one service", async () => {
  const other: ModelEntry = { ref: "other/chat", provider: "other", vendor: "other.example", model: "chat" };
  writeProviderOrder([accountKey("other.example"), accountKey("api.deepseek.com")]);
  render(<ModelUsage models={[...MODELS, other]} roles={ROLES} main={MODELS[0].ref} busy="" protocol={{}} onMain={() => {}} onRole={() => {}} />);
  await userEvent.click(field("默认模型"));
  expect(heads()).toEqual(["other", "deepseek"]);
  expect(menuRows().map((row) => row.dataset.value)).toEqual(["other/chat", "deepseek/deepseek-flash", "deepseek/deepseek-pro"]);
});

it("keeps naming effort fixed off even when the model exposes effort levels", async () => {
  const onRole = vi.fn();
  const onEffort = vi.fn();
  const models = MODELS.map((m) => ({ ...m, efforts: ["auto", "disabled", "high", "max"] }));
  render(<ModelUsage models={models} roles={{ ...withRole(ROLES, "title", models[1].ref), efforts: { title: "high", subagent: "high" } }}
    main={models[0].ref} effort="max" busy="" protocol={{}} onMain={() => {}} onRole={onRole} onEffort={onEffort} />);
  const naming = screen.getByLabelText("自动命名的思考强度 · 不适用");
  expect(naming.getAttribute("aria-disabled")).toBe("true");
  expect(naming.textContent).toBe("不适用");
  await userEvent.click(naming);
  expect(openMenu()).toBeNull();
  expect(onRole).not.toHaveBeenCalled();
  expect(onEffort).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: /^子代理的思考强度 ·/ }));
  await userEvent.click(menuRows().find((r) => r.dataset.value === "max")!);
  expect(onRole).toHaveBeenCalledWith("subagent", models[1].ref, "max");
});

it("offers the vision row only models that read images, and no other row loses its models", async () => {
  draw();
  await userEvent.click(field("看图"));
  expect(menuRows().map((r) => r.dataset.value)).toEqual(["", "deepseek/deepseek-flash"]);
  expect(menuRows()[1].textContent).toContain("读图");
  await userEvent.click(field("子代理"));
  expect(menuRows().map((r) => r.dataset.value)).toContain("deepseek/deepseek-pro");
});

it("keeps a vision model chosen earlier visible when it is not declared to read images", () => {
  const roles: RoleAssignments = { ...ROLES, roles: ROLES.roles.map((r) => (r.key === "vision" ? { ...r, model: "deepseek/deepseek-pro" } : r)) };
  render(<ModelUsage models={MODELS} roles={roles} main="deepseek/deepseek-flash" busy="" protocol={{}} onMain={vi.fn()} onRole={vi.fn()} />);
  const vision = field("看图");
  expect(vision.querySelector(".usage-picker-name")?.textContent).toBe("deepseek/deepseek-pro（未声明读图）");
});
