// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./testkit";
import { WorkbenchPanel } from "./WorkbenchPanel";
import { useConversationFiles } from "./useConversationFiles";
import { MockPort } from "../port/mock";
import type { AgentPort } from "../port/port";

afterEach(cleanup);

// The snapshot the conversation left behind, told apart from the worktree's
// own state: the mock's diff speaks of shell permissions, this one does not.
const snapshot = [
  "--- a/internal/provider/retry.go",
  "+++ b/internal/provider/retry.go",
  "@@ -1,2 +1,2 @@",
  "-func allows(cmd string) bool {",
  "+func allows(cmd string) bool { // 快照里的改动",
].join("\n");

function Harness({ port }: { port: AgentPort }) {
  const [presses, setPresses] = useState(0);
  const files = useConversationFiles(port, "/w", false, true, () => {}, () => {});
  return (
    <>
      <button onClick={() => files.openDiff("internal/provider/retry.go", snapshot)}>diff</button>
      <button onClick={() => setPresses((n) => n + 1)}>files</button>
      <WorkbenchPanel scheme="dark" shown changes={[]} onSurfaces={vi.fn()} onCloseManual={vi.fn()} onExternal={vi.fn()} manual tabs={[]}
        port={port} fileRequest={files.request} toggleFiles={presses} />
    </>
  );
}

describe("a change the conversation recorded", () => {
  it("is opened in the workbench as the record of that change", async () => {
    render(<Harness port={new MockPort()} />);
    await userEvent.click(screen.getByText("diff"));
    await waitFor(() => expect(document.querySelector(".workbench-diff")).toBeTruthy());
    expect(document.querySelector(".workbench-diff")!.textContent).toContain("快照里的改动");
  });

  it("is shown instead of the worktree's own diff, which is a different thing", async () => {
    render(<Harness port={new MockPort()} />);
    await userEvent.click(screen.getByText("diff"));
    await waitFor(() => expect(document.querySelector(".workbench-diff")).toBeTruthy());
    expect(document.querySelector(".workbench-diff")!.textContent).not.toContain("package permission");
  });
});
