// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { DeliveryCard } from "./DeliveryCard";
import { grantedFilePath } from "../grantedfiles";
import type { ReplyActions } from "../cards/SayCard";

afterEach(cleanup);

const actions = (): ReplyActions => ({
  onQuote: () => {},
  canRegenerate: () => false,
  canBranch: () => false,
  hasLaterTurns: () => false,
  onRegenerate: () => {},
  onBranch: () => {},
});

it("names the delivered file by the path the workbench holds it under", () => {
  const { container } = render(<DeliveryCard files={[{ path: "src/App.vue" }]} reply={actions()} />);
  expect(container.querySelector(".delivery-open")!.getAttribute("data-target")).toBe("src/App.vue");
});

it("names a file in an authorized folder by the path the workbench holds it under", () => {
  const file = { root: "/library", path: "notes/plan.md" };
  const { container } = render(<DeliveryCard files={[file]} reply={actions()} />);
  expect(container.querySelector(".delivery-open")!.getAttribute("data-target")).toBe(grantedFilePath("/library", "notes/plan.md"));
});
