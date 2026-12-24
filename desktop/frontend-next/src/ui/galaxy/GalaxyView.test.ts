import { describe, expect, it } from "vitest";
import { workspaceInspectRoots, workspaceNameMap } from "./GalaxyView";

describe("workspace primary and auxiliary star names", () => {
  it("tags primary and granted folders from extraRoots", () => {
    const roots = workspaceInspectRoots([{
      root: "/work/audio-analysis-ui",
      name: "audio-analysis-ui",
      workspaceRoots: ["/work/audio-analysis-ui"],
      extraRoots: ["/work/audio-analysis-backend"],
    }]);
    expect(roots).toEqual(["/work/audio-analysis-ui", "/work/audio-analysis-backend"]);
    const names = workspaceNameMap([{
      root: "/work/audio-analysis-ui",
      name: "audio-analysis-ui",
      workspaceRoots: ["/work/audio-analysis-ui"],
      extraRoots: ["/work/audio-analysis-backend"],
    }], {});
    expect(names.get("/work/audio-analysis-ui")).toBe("audio-analysis-ui（主）");
    expect(names.get("/work/audio-analysis-backend")).toBe("audio-analysis-ui（辅）");
  });

  it("numbers multiple auxiliary folders and leaves plain workspaces untagged", () => {
    const names = workspaceNameMap([
      { root: "/work/front", name: "front", extraRoots: ["/work/api", "/work/admin"] },
      { root: "/work/solo", name: "solo", workspaceRoots: ["/work/solo"] },
    ], { "/work/front": "项目甲" });
    expect(names.get("/work/front")).toBe("项目甲（主）");
    expect(names.get("/work/api")).toBe("项目甲（辅1）");
    expect(names.get("/work/admin")).toBe("项目甲（辅2）");
    expect(names.get("/work/solo")).toBe("solo");
  });

  it("keeps the auxiliary tag even when the folder is also a remembered workspace", () => {
    const names = workspaceNameMap([
      { root: "/work/gx-remote-desk", name: "gx-remote-desk" },
      { root: "/work/gx-remote-ui", name: "gx-remote-ui", extraRoots: ["/work/gx-remote-desk"] },
    ], {});
    expect(names.get("/work/gx-remote-ui")).toBe("gx-remote-ui（主）");
    expect(names.get("/work/gx-remote-desk")).toBe("gx-remote-ui（辅）");
  });
});
