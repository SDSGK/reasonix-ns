// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "./testkit";
import { MeterRail } from "./MeterRail";

afterEach(cleanup);

// The diff count lives above the composer now. The bottom rail used to mirror
// it, which meant every finished session carried the same number twice — once
// as the pill on the input and once here. It must stay gone from the footer.
it("does not repeat the file-change count in the bottom rail", () => {
  render(
    <MeterRail
      tps={0} trail={[]} running={false} speed={{ output: 0, modelSeconds: 0, average: 0, firstToken: 0 }}
      metrics={{ hit: 0, miss: 0 }} ctx={null} mcp={[]} compact={{ phase: "idle" } as never} cost={[]} wallet={{} as never}
      hideAmounts={false} jobs={[]} onSettings={vi.fn()} onCancelJob={vi.fn(async () => {})}
    />,
  );
  expect(screen.queryByRole("button", { name: /文件已更改/ })).toBeNull();
});
