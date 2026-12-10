import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SOURCE_COPY } from "./usage_sources";

// The kernel owns the sources it bills to: the list lives in the kernel's own
// file, and this build only says what each one is called. A source the kernel
// adds and this build has no words for would be spent money with nothing to
// show for it, so the list is read here and held to.
const list = new URL("../../../../internal/contract/event/usage_sources.json", import.meta.url);
const sources: string[] = JSON.parse(readFileSync(list, "utf8")).sources;

describe("the usage sources", () => {
  it("every source the kernel bills to has words here", () => {
    const missing = sources.filter((source) => !SOURCE_COPY[source]);
    expect(missing, "these sources would be shown under their own id").toEqual([]);
  });

  it("names no source the kernel does not bill to", () => {
    const extra = Object.keys(SOURCE_COPY).filter((source) => !sources.includes(source));
    expect(extra, "these words are for a source that is never billed to").toEqual([]);
  });
});
