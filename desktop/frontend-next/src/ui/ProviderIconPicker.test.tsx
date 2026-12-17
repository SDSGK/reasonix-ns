// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import { ProviderIconPicker } from "./ProviderIconPicker";
import { ServiceMark } from "./ServiceMark";

afterEach(cleanup);

describe("自定义来源图标", () => {
  it("展开后同时给出厂商图标与工作区图标两组候选", async () => {
    const onChange = vi.fn();
    render(<ProviderIconPicker id="my-gw" value="" onChange={onChange} />);
    await userEvent.click(screen.getByRole("button", { name: "选择图标" }));
    expect(screen.getByText("厂商图标")).toBeTruthy();
    expect(screen.getByText("工作区图标")).toBeTruthy();
    // 两组里各至少有一个可点选项
    expect(screen.getByRole("menuitemradio", { name: "DeepSeek" })).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: "globe" })).toBeTruthy();
  });

  it("选中一个厂商图标后回传 slug 并关闭", async () => {
    const onChange = vi.fn();
    render(<ProviderIconPicker id="my-gw" value="" onChange={onChange} />);
    await userEvent.click(screen.getByRole("button", { name: "选择图标" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "DeepSeek" }));
    expect(onChange).toHaveBeenCalledWith("deepseek");
  });

  it("选中一个工作区图标后回传图标名", async () => {
    const onChange = vi.fn();
    render(<ProviderIconPicker id="my-gw" value="" onChange={onChange} />);
    await userEvent.click(screen.getByRole("button", { name: "选择图标" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "brain" }));
    expect(onChange).toHaveBeenCalledWith("brain");
  });

  it("ServiceMark 认得厂商图标与项目图标，未知回退 server", () => {
    const vendor = render(<ServiceMark mark="deepseek" id="x" />);
    expect(vendor.container.querySelector(".vendor-mark")).toBeTruthy();
    cleanup();
    const project = render(<ServiceMark mark="brain" id="x" />);
    expect(project.container.querySelector(".studio-icon")).toBeTruthy();
    cleanup();
    const fallback = render(<ServiceMark mark="nonsense" id="x" />);
    expect(fallback.container.querySelector(".mi-mono")).toBeTruthy();
  });
});
