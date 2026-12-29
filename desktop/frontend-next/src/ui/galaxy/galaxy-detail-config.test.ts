// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import type { GalaxyProject } from "./types";
import { ProjectDetail, type ProjectSettings } from "./ProjectDetail";
import { inheritedDefaults, mergeProjectSettings, projectConfigToSave } from "./galaxy-detail-config";

const project = {
  id: "a", source: "workspace", name: "a", dir: "/work/a", group: "/work/a",
  type: "boot", enabled: true, runnable: true, port: 9998,
  status: { state: "stopped", listening: false },
} as unknown as GalaxyProject;

describe("planet profile inherited defaults and individual overrides", () => {
  it("echoes global defaults and saves only customised inherited fields", () => {
    const defaults = inheritedDefaults({
      defaultJdk: "jdk17", defaultXmx: "512m", defaultXms: "256m",
      defaultVmArgs: "-Dfile.encoding=UTF-8", defaultBuildArgs: "clean package",
    });
    expect(defaults.jdk).toBe("jdk17");
    const effective = mergeProjectSettings({ port: 9998, enabled: true, notes: "星球的备注" }, defaults, { xmx: "2g" });
    expect(effective.xmx).toBe("2g");
    expect(effective.xms).toBe("256m");
    expect(effective.vmArgs).toBe("-Dfile.encoding=UTF-8");
    expect(projectConfigToSave({ ...effective, xmx: "2g", notes: "星球的备注" }, new Set(["xmx"])))
      .toEqual({
        enabled: true, port: 9998, jdk: "", xmx: "2g", xms: "", vmArgs: "", buildArgs: "",
        programArgs: "", notes: "星球的备注", preLaunchCommand: "",
        contextPath: "", buildScript: "",
      });
  });

  it("shows inherited values in the form and lets one star override them", () => {
    const onSaveSettings = vi.fn();
    const defaults: ProjectSettings = { jdk: "jdk17", xmx: "512m", xms: "512m", vmArgs: "-Dfile.encoding=UTF-8", buildArgs: "clean package" };
    const { container } = render(createElement(ProjectDetail, {
      project, settings: { enabled: true, port: 9998, ...defaults }, defaults, overrides: {},
      onAction: () => {}, onSaveSettings,
    }));
    const input = (label: string) => [...container.querySelectorAll(".studio-galaxy-field")]
      .find((el) => el.textContent?.includes(label))?.querySelector("input") as HTMLInputElement;
    expect(input("最大堆 -Xmx").value).toBe("512m");
    expect(container.querySelectorAll(".studio-galaxy-origin[data-custom]").length).toBe(0);
    fireEvent.change(input("最大堆 -Xmx"), { target: { value: "2g" } });
    expect(container.querySelectorAll(".studio-galaxy-origin[data-custom]").length).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "保存配置" }));
    expect(onSaveSettings.mock.calls[0][1].xmx).toBe("2g");
    expect(onSaveSettings.mock.calls[0][1].jdk).toBe("");
  });

  it("restores the inherited default when an overridden field is cleared", () => {
    const defaults: ProjectSettings = { xmx: "512m" };
    const { container } = render(createElement(ProjectDetail, {
      project, settings: { enabled: true, port: 9998, xmx: "2g" }, defaults, overrides: { xmx: "2g" },
      onAction: () => {},
    }));
    const xmx = [...container.querySelectorAll(".studio-galaxy-field")]
      .find((el) => el.textContent?.includes("最大堆 -Xmx"))!.querySelector("input") as HTMLInputElement;
    expect(xmx.value).toBe("2g");
    fireEvent.click(container.querySelector(".studio-galaxy-origin-reset")!);
    expect(xmx.value).toBe("512m");
    expect(container.querySelectorAll(".studio-galaxy-origin[data-custom]").length).toBe(0);
  });
});
