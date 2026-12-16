// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useSubagentNotices } from "./useSubagentNotices";
import { clearToasts, readToasts } from "../state/toasts";
import type { Task } from "./panels/Agents";

const task = (id: string, running: boolean, children = 0): Task =>
  ({
    t: "tool",
    id,
    running,
    children: Array.from({ length: children }, (_, i) => ({ id: `s${i}` })),
    tool: { name: "task", id: `call-${id}`, readOnly: false },
  }) as unknown as Task;

describe("subagent notices", () => {
  it("renders without crashing on an empty task list", () => {
    function Probe({ tasks }: { tasks: Task[] }) {
      useSubagentNotices(tasks);
      return null;
    }
    const { container } = render(<Probe tasks={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders with running delegates without crashing", () => {
    function Probe({ tasks }: { tasks: Task[] }) {
      useSubagentNotices(tasks);
      return null;
    }
    const { container } = render(<Probe tasks={[task("a", true, 3), task("b", false, 1)]} />);
    expect(container.firstChild).toBeNull();
  });
});

// A finished delegate is the model's news. The kernel returns its result to
// the model through the tool result; the person must not be interrupted.
describe("a delegate landing", () => {
  function Probe({ tasks }: { tasks: Task[] }) {
    useSubagentNotices(tasks);
    return null;
  }

  it("raises no toast when a delegate completes normally", () => {
    clearToasts();
    const running = task("a", true, 2);
    const { rerender } = render(<Probe tasks={[running]} />);
    rerender(<Probe tasks={[task("a", false, 3)]} />);
    expect(readToasts().map((t) => t.text)).toEqual([]);
  });

  it("still raises a toast when a delegate fails", () => {
    clearToasts();
    const failed = { ...task("b", false, 1), tool: { name: "task", id: "call-b", readOnly: false, err: "boom" } } as unknown as Task;
    const { rerender } = render(<Probe tasks={[task("b", true, 1)]} />);
    rerender(<Probe tasks={[failed]} />);
    expect(readToasts().some((t) => t.text.includes("失败"))).toBe(true);
  });
});
