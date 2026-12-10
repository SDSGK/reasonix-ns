// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { ROLE_COPY } from "./ModelUsage";

// The kernel owns the roles and the order it draws them in; the window owns
// only how each one is worded. A role the kernel names that this has no words
// for would be drawn under its own name - so every role needs words here.
describe("the words each role is drawn with", () => {
  it("covers every role the kernel names", () => {
    // The list the kernel sends, in the order it sends it.
    const roles = [
      "planner", "subagent", "vision", "guardian", "recovery",
      "triage", "decision", "advisor", "title",
    ];
    const missing = roles.filter((role) => !ROLE_COPY[role]);
    expect(missing, "these roles would be drawn under their own name").toEqual([]);
  });

  it("names a name and a purpose for each role", () => {
    for (const [role, copy] of Object.entries(ROLE_COPY)) {
      expect(copy.length, `${role} has no name and no purpose`).toBe(2);
      expect(copy[0], `${role} has no name`).toBeTruthy();
      expect(copy[1], `${role} has no purpose`).toBeTruthy();
    }
  });
});
