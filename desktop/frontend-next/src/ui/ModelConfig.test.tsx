// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "./testkit";
import { ModelConfig } from "./ModelConfig";

afterEach(cleanup);

const setup = (over: Partial<Parameters<typeof ModelConfig>[0]> = {}) => {
  const onLimits = vi.fn();
  const onPrices = vi.fn();
  const view = render(<ModelConfig models={["minimax-m4"]}
    limits={{}} onLimits={onLimits} inherited={() => null}
    prices={{}} onPrices={onPrices} {...over} />);
  return { ...view, onLimits, onPrices };
};

import { vi } from "vitest";

describe("合并的模型配置列表", () => {
  it("每个模型只出现一行，同时含基本设置和可选价格设置", () => {
    const { container } = setup();
    expect(container.querySelectorAll(".mc-row[data-model]")).toHaveLength(1);
    const row = container.querySelector(".mc-row")!;
    expect(row.textContent).toContain("基本设置");
    expect(row.textContent).toContain("可选价格设置");
    // 两类字段都在同一行里
    expect(row.querySelector('[data-value="model-window"]')).toBeTruthy();
    expect(row.querySelector('[data-value="model-max-output"]')).toBeTruthy();
    expect(row.querySelector('[data-value="model-price-input"]')).toBeTruthy();
    expect(row.querySelector('[data-value="model-price-output"]')).toBeTruthy();
    expect(row.querySelector('[data-value="model-price-cache"]')).toBeTruthy();
    expect(row.querySelector('[data-value="model-price-currency"]')).toBeTruthy();
  });

  it("token 窗口与价格各自写入对应状态，互不串台", async () => {
    const { onLimits, onPrices } = setup();
    fireEvent.change(screen.getByRole("textbox", { name: "minimax-m4 的上下文窗口" }), { target: { value: "200" } });
    fireEvent.change(screen.getByRole("textbox", { name: "minimax-m4 的输入单价" }), { target: { value: "1.5" } });
    expect(onLimits).toHaveBeenCalledWith({ "minimax-m4": { win: "209715200", out: "" } });
    expect(onPrices).toHaveBeenCalledWith({ "minimax-m4": expect.objectContaining({ inp: "1.5" }) });
  });

  it("shows the full model name when it fits instead of truncating by character count", () => {
    const full = "MiniMax-M2.1-Flash-Long-20261222";
    const { container } = setup({ models: [full] });
    expect(container.querySelector(".mc-name .me-name")!.textContent).toBe(full);
  });

  it("多个模型各自成行，名字不重复成两个列表", () => {
    const { container } = setup({ models: ["minimax-m4", "deepseek-v4"] });
    expect(container.querySelectorAll(".mc-row")).toHaveLength(2);
    expect(container.querySelectorAll("ul")).toHaveLength(1);
  });
});
