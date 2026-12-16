import { MockHook } from "./mock_hook";
import type { EnvironmentReport } from "./environment";

// Mock startup detection. One runtime has a second version off PATH and one is
// missing, so the settings page can be read in every state without a real host.
const mockEnvironment: EnvironmentReport = {
  os: "linux/amd64",
  enabled: true,
  probes: ["node --version", "go version", "java -version"],
  extraPaths: [],
  runtimes: [
    { binary: "node", version: "v22.4.0", path: "/usr/local/bin/node", found: true, otherVersions: ["v12.22.1", "v16.19.1"] },
    { binary: "go", version: "go1.23.0", path: "/usr/local/go/bin/go", found: true },
    { binary: "java", version: "openjdk 17", path: "/opt/jdks/jdk-17/bin/java", found: true, offPath: true },
    { binary: "deno", version: "", path: "", found: false, error: "not found" },
  ],
  prompt: "## Environment\n\n- OS: linux/amd64\n\nDetected tools:\n- node: v22.4.0; other versions: v12.22.1, v16.19.1\n- go: go1.23.0\n- java: openjdk 17 installed but not on PATH (versions: openjdk 17); configure PATH to use\n- deno: not found",
};

export class MockEnvironment extends MockHook {
  async environment(): Promise<EnvironmentReport> {
    return structuredClone(mockEnvironment);
  }
  async refreshEnvironment(): Promise<EnvironmentReport> {
    return structuredClone(mockEnvironment);
  }
}
