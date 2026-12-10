import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MARKS } from "./vendormarks";

// The vendors are the kernel's: a preset declares the vendor it runs, and the
// list of those vendors lives in internal/contract/config/vendor_slugs.json.
// A mark here for a vendor the kernel does not serve draws something nobody
// can reach; a vendor the kernel serves with no mark here shows nothing.
const list = new URL("../../../../internal/contract/config/vendor_slugs.json", import.meta.url);
const vendors: string[] = JSON.parse(readFileSync(list, "utf8")).vendors;

describe("the vendor marks", () => {
  it("cover every vendor the kernel serves", () => {
    const missing = vendors.filter((vendor) => !(vendor in MARKS));
    expect(missing, "these vendors would be drawn without a name").toEqual([]);
  });

  it("name no vendor the kernel does not serve", () => {
    const extra = Object.keys(MARKS).filter((vendor) => !vendors.includes(vendor));
    expect(extra, "these marks are for a vendor nothing serves").toEqual([]);
  });

  it("give every vendor a name to read", () => {
    for (const [vendor, mark] of Object.entries(MARKS)) {
      expect(mark.name, `${vendor} has no name`).toBeTruthy();
    }
  });
});
