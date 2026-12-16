import { describe, expect, it } from "vitest";
import { toTokens, tokenPreview } from "./contextUnits";

describe("context window units", () => {
  it("multiplies by 1024 powers, never 1000", () => {
    expect(toTokens("1", "MB")).toBe(1048576);
    expect(toTokens("128", "KB")).toBe(131072);
    expect(toTokens("128", "byte")).toBe(128);
    expect(toTokens("1", "KB")).toBe(1024);
  });

  it("treats an empty or non-numeric value as zero", () => {
    expect(toTokens("", "MB")).toBe(0);
    expect(toTokens("  ", "KB")).toBe(0);
    expect(toTokens("abc", "byte")).toBe(0);
  });

  it("shows the token preview beside the typed value", () => {
    expect(tokenPreview("1", "MB")).toBe("1,048,576");
    expect(tokenPreview("128", "KB")).toBe("131,072");
    expect(tokenPreview("128", "byte")).toBe("128");
  });
});
