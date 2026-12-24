// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EditorView } from "@codemirror/view";
import "./testkit";
import { WorkbenchPanel } from "./WorkbenchPanel";
import { MockPort } from "../port/mock";
import { relativeInside } from "./useWorkbenchFiles";

afterEach(cleanup);

it("converts an absolute disk path inside the workspace to a relative name", () => {
  expect(relativeInside("D:\\Abonnet-gx\\gx-yxhApp-ui", "D:\\Abonnet-gx\\gx-yxhApp-ui\\pages\\a.vue"))
    .toBe("pages/a.vue");
  expect(relativeInside("/work/app", "/work/app/src/a.vue")).toBe("src/a.vue");
  expect(relativeInside("/work/app", "/elsewhere/a.vue")).toBe("");
});

it("asks preview info with a relative name for a dirty absolute-path file", async () => {
  const port = new MockPort();
  vi.spyOn(port, "workspaceFile").mockImplementation(async (path) => ({
    path, content: `# ${path}\n`, revision: "v1", observedVersion: "v1",
  }));
  const preview = vi.spyOn(port, "workspacePreviewInfo");
  const root = "D:\\Abonnet-gx\\gx-yxhApp-ui";
  const disk = "D:\\Abonnet-gx\\gx-yxhApp-ui\\README.md";
  const props = {
    port, workspaceRoot: root, scheme: "dark" as const, shown: true, changes: [],
    onSurfaces: vi.fn(), onCloseManual: vi.fn(), onExternal: vi.fn(), manual: true, tabs: [],
    fileRequest: { path: disk },
  };
  const { container } = render(<WorkbenchPanel {...props} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "编辑" }, { timeout: 8000 }));
  const editor = await waitFor(() => {
    const el = container.querySelector(".cm-content");
    if (!el) throw new Error("editor not mounted");
    return EditorView.findFromDOM(el as HTMLElement)!;
  });
  act(() => editor.dispatch({ changes: { from: editor.state.doc.length, insert: "local draft" } }));
  await waitFor(() => expect(preview).toHaveBeenCalled());
  expect(preview.mock.calls[0][0].path).toBe("README.md");
});
