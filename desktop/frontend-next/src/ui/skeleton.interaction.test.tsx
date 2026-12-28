// @vitest-environment jsdom
import { expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "./testkit";
import { ConversationSkeleton, TreeSkeleton } from "./Skeleton";

it("draws a shimmering skeleton for the conversation while history loads", () => {
  const { container } = render(<ConversationSkeleton />);
  expect(screen.getByRole("status", { name: "Loading conversation" }).getAttribute("aria-busy")).toBe("true");
  expect(container.querySelectorAll(".rx-skel-bar").length).toBeGreaterThan(3);
});

it("draws five shimmering rows while the session tree loads", () => {
  const { container } = render(<TreeSkeleton />);
  expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  expect(container.querySelectorAll(".rx-skel-tree-row").length).toBe(5);
});

it("shows the conversation skeleton only while history is still loading", () => {
  const sources = import.meta.glob("./Transcript.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const src = sources["./Transcript.tsx"]!;
  expect(src).toMatch(/items\.length === 0 && \(historyPaging\?\.busy \|\| historyPaging\?\.hasMore\) && <ConversationSkeleton \/>/);
});
