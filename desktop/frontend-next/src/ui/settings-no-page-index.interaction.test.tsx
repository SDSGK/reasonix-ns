// @vitest-environment jsdom
import "./testkit";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Settings } from "./Settings";
import { MockPort } from "../port/mock";
import { MockHub } from "../port/mock_hub";

afterEach(cleanup);

function draw(at: string) {
  render(<Settings hub={new MockHub()} port={new MockPort()} status={null} at={at}
    theme="light" onTheme={() => {}} contrast="" onContrast={() => {}} weight="" onWeight={() => {}}
    look={{}} onLook={() => {}} reloadThemes={() => {}} onClose={vi.fn()} onChanged={() => {}} onError={() => {}}
    account={null} accountUnread="" reloadAccount={() => {}} />);
}

it("draws no index of the page's blocks above the column", async () => {
  draw("appearance");
  await screen.findByRole("tab", { name: /^外观/ });
  expect(document.querySelector(".page-index")).toBeNull();
  expect(document.querySelector('[data-action="settings.page-index"]')).toBeNull();
  expect(screen.queryByRole("navigation", { name: "本页包含" })).toBeNull();
});

it("keeps the page's blocks in the tree on the left and lands on the one it names", async () => {
  draw("appearance");
  const leaf = await waitFor(() => {
    const found = document.querySelector<HTMLButtonElement>('.prefs-leaf[data-target="size"]');
    expect(found).toBeTruthy();
    return found!;
  });
  await userEvent.click(leaf);
  await waitFor(() => expect(document.querySelector('[data-setting="size"]')?.hasAttribute("data-landed")).toBe(true));
});

it("still finds a setting by search and lands on it", async () => {
  draw("session");
  await userEvent.type(screen.getByRole("textbox", { name: "搜索设置" }), "柔和");
  const hit = await screen.findByRole("option", { name: /文字对比度/ });
  await userEvent.click(hit);
  await waitFor(() => expect(document.querySelector('[data-setting="contrast"]')?.hasAttribute("data-landed")).toBe(true));
});
