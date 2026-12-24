// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "./testkit";
import { ChangedFilesPill } from "./ChangedFilesPill";

afterEach(cleanup);

it("opens the file list only from the pill, not from the blank row beside it", () => {
  const { container } = render(<ChangedFilesPill
    changes={[{ path: "src/a.js", status: "M", insertions: 2 }]}
    onOpen={vi.fn()}
  />);
  const row = container.querySelector(".changedpill-row")!;
  const pill = container.querySelector(".changedpill")!;
  fireEvent.mouseEnter(row);
  expect(container.querySelector(".changedpill-pop")).toBeNull();
  fireEvent.mouseEnter(pill);
  expect(container.querySelector(".changedpill-pop")).not.toBeNull();
  fireEvent.mouseLeave(row);
  expect(container.querySelector(".changedpill-pop")).toBeNull();
});
