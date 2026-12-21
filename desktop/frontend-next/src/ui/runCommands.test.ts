// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { commandLines, isShellLang, requestRun, runRequest, shellOf, watchRun } from "./runCommands";

afterEach(() => requestReset());
function requestReset() {
  // No reset export: use a fresh request with sentinel values to clear.
  requestRun("", "", "");
}

describe("which fences get a run button", () => {
  it("accepts command lines only", () => {
    for (const lang of ["bash", "sh", "shell", "zsh", "powershell", "pwsh", "ps1"]) {
      expect(isShellLang(lang)).toBe(true);
    }
    for (const lang of ["python", "js", "typescript", "json", "go", "sql", "html", ""]) {
      expect(isShellLang(lang)).toBe(false);
    }
  });

  it("keeps PowerShell distinct and uses the default shell for POSIX", () => {
    expect(shellOf("powershell")).toBe("powershell");
    expect(shellOf("PS1")).toBe("powershell");
    expect(shellOf("bash")).toBe("");
    expect(shellOf("python")).toBe("");
  });
});

describe("command lines", () => {
  it("drops blank lines and whole-line comments", () => {
    expect(commandLines("curl http://x\n# a comment\n\n  \nopen http://x")).toEqual([
      "curl http://x", "open http://x",
    ]);
  });

  it("keeps code exactly as written (continuations included)", () => {
    expect(commandLines("docker compose ps \\\n  --all")).toEqual(["docker compose ps \\", "  --all"]);
  });
});

describe("run request store", () => {
  it("broadcasts a request with a rising nonce", () => {
    const seen: number[] = [];
    const stop = watchRun(() => { const r = runRequest(); if (r) seen.push(r.nonce); });
    requestRun("echo hi", "", "test");
    const first = runRequest()!;
    expect(first.code).toBe("echo hi");
    requestRun("echo bye", "", "test");
    expect(runRequest()!.nonce).toBeGreaterThan(first.nonce);
    expect(seen.length).toBeGreaterThanOrEqual(2);
    stop();
  });
});
