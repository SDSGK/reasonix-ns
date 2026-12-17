// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import "../testkit";
import { WorkedLine } from "./WorkedLine";

afterEach(cleanup);

describe("the worked line", () => {
  it("says the turn is done and how long it ran, in the compact form", () => {
    const box = render(<WorkedLine ms={65_000} />).container;
    expect(box.querySelector(".rc-t")?.textContent).toBe("已完成 · 1m 5s");
    expect(box.querySelector(".rc-tick")).toBeTruthy();
  });

  it("keeps when the turn began for the hover, when the kernel knows", () => {
    const at = new Date(2026, 9, 13, 14, 5).getTime();
    const box = render(<WorkedLine ms={65_000} startedAt={at} />).container;
    expect(box.querySelector(".rc-t")?.textContent).not.toContain("14:05");
    expect(box.querySelector(".rc-ok")?.getAttribute("title")).toContain("14:05 开始");
  });
});

describe("运行与等待分开显示", () => {
  it("等待时间单独展示，运行时间是从总时长里扣除等待后的值", () => {
    // 总时长 70 分钟，其中等待 60 分钟 → 运行 10 分钟
    const total = 70 * 60_000;
    const wait = 60 * 60_000;
    const box = render(<WorkedLine ms={total} waitedMs={wait} />).container;
    const label = box.querySelector(".rc-t")?.textContent ?? "";
    expect(label).toContain("等待");
    expect(label).toContain("运行");
    // 运行时长是 10 分钟，不是 70 分钟
    expect(label).toContain("10m");
    expect(label).not.toContain("70m");
  });

  it("悬浮展示运行、等待与合计三项", () => {
    const box = render(<WorkedLine ms={70 * 60_000} waitedMs={60 * 60_000} />).container;
    const title = box.querySelector(".rc-ok")?.getAttribute("title") ?? "";
    expect(title).toContain("运行");
    expect(title).toContain("等待");
    expect(title).toContain("合计");
  });

  it("没有等待时维持原样，不显示两段", () => {
    const box = render(<WorkedLine ms={65_000} />).container;
    expect(box.querySelector(".rc-t")?.textContent).toBe("已完成 · 1m 5s");
  });
});
