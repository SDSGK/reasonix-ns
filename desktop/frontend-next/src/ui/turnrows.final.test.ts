// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { finalAnswerIds } from "./turnrows";
import type { Item } from "../state/session";

// A turn can say several things: the model reports as it works and then
// delivers. The sentences before the last one are progress, and the actions
// of a finished reply - branch it, run it again - mean nothing on them.
describe("which sentence ended the turn", () => {
  const say = (id: string, text: string): Item => ({ t: "say", id, text, done: true } as Item);
  const user = (id: string): Item => ({ t: "user", id, text: id } as Item);

  it("names the last sentence with words in each turn", () => {
    const finals = finalAnswerIds([
      user("u1"),
      say("s1", "I will look at the file."),
      say("s2", "Found it. The cause is a stale lock."),
      user("u2"),
      say("s3", "Fixed and verified."),
    ]);
    expect([...finals]).toEqual(["s2", "s3"]);
  });

  it("does not count a sentence that is only thinking", () => {
    const finals = finalAnswerIds([
      user("u1"),
      { t: "say", id: "s1", text: "", reasoning: "thinking out loud", done: true } as Item,
      say("s2", "The answer."),
    ]);
    expect([...finals]).toEqual(["s2"]);
  });

  it("names nothing when the turn said nothing", () => {
    const finals = finalAnswerIds([
      user("u1"),
      { t: "say", id: "s1", text: "", reasoning: "only thinking", done: true } as Item,
    ]);
    expect(finals.size).toBe(0);
  });

  it("does not let a queued line split a turn", () => {
    const finals = finalAnswerIds([
      user("u1"),
      say("s1", "Working on it."),
      { t: "user", id: "u2", text: "queued", pending: true } as Item,
      say("s2", "Done."),
    ]);
    // The queued line has not happened yet, so the turn it would have started
    // is still the one being worked on: "Working on it." is the progress and
    // "Done." is the sentence that ended it.
    expect([...finals]).toEqual(["s2"]);
  });
});
