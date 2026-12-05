import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// The usage rows are pickers, not drop-downs: a row names itself and the value
// it holds, and the choices live in a panel that opens on top of the page.

/** The control a usage row opens: its own name, then the value it holds. */
export const usageTrigger = (name: string) => screen.getByRole("button", { name: new RegExp("^" + name + " ·") });

/** What the row holds now: the model's exact identifier, or nothing. */
export const usageValue = (trigger: HTMLElement) => trigger.querySelector(".usage-picker-ref")?.textContent ?? "";

/** The rows of the panel that is open. */
export const usageRows = () => [...(document.querySelector(".usage-menu:not([hidden])")?.querySelectorAll<HTMLElement>("button.mi") ?? [])];

/** Opens a usage row and returns what it offers. */
export async function openUsage(name: string) {
  await userEvent.click(usageTrigger(name));
  return usageRows();
}

/** What a usage row offers, read without leaving its panel open. */
export async function usageRefs(name: string) {
  const rows = await openUsage(name);
  const refs = rows.map((row) => row.dataset.value ?? "");
  await userEvent.keyboard("{Escape}");
  return refs;
}

/** Picks a model in a usage row. */
export async function pickUsage(name: string, value: string) {
  const rows = await openUsage(name);
  await userEvent.click(rows.find((row) => row.dataset.value === value)!);
}

/** Picks the first model a usage row offers, other than the one it holds. */
export async function pickAnotherUsage(name: string, current: string) {
  const rows = await openUsage(name);
  const other = rows.find((row) => row.dataset.value && row.dataset.value !== current);
  await userEvent.click(other!);
  return other!.dataset.value!;
}
