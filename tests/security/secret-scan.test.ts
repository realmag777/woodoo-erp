import { describe, expect, it } from "vitest";

import {
  ensureDocker,
  SecurityCheckError,
  type CommandResult,
  type CommandRunner,
} from "@/scripts/security/docker.mts";
import {
  GITLEAKS_IMAGE,
  scanHistory,
  scanTree,
  workingTreeFiles,
} from "@/scripts/security/gitleaks.mts";

// The end-to-end self-test of the scanner (a fake key committed to a throwaway clone) runs in
// `npm run security` itself, because it needs Docker. These tests cover the logic around it.

function runner(result: Partial<CommandResult>, calls: string[][] = []): CommandRunner {
  return (command, args) => {
    calls.push([command, ...args]);
    return { status: 0, stdout: "", stderr: "", ...result };
  };
}

describe("ensureDocker", () => {
  it("passes when the Docker daemon answers", () => {
    expect(() => ensureDocker("The secret scan", runner({ stdout: "29.9.1\n" }))).not.toThrow();
  });

  it("fails with a readable message when Docker is not running", () => {
    const notRunning = runner({ status: 1, stderr: "Cannot connect to the Docker daemon" });

    expect(() => ensureDocker("The secret scan", notRunning)).toThrow(SecurityCheckError);
    expect(() => ensureDocker("The secret scan", notRunning)).toThrow(
      /Docker is not running\. The secret scan runs in Docker; start Docker Desktop/,
    );
  });

  it("fails with a readable message when the Docker CLI is missing", () => {
    const missing = Object.assign(new Error("spawn docker ENOENT"), { code: "ENOENT" });

    expect(() => ensureDocker("The secret scan", runner({ status: null, error: missing }))).toThrow(
      /Docker is not installed or not on PATH/,
    );
  });
});

describe("gitleaks scans", () => {
  it("pins an exact image version", () => {
    expect(GITLEAKS_IMAGE).toMatch(/^zricethezav\/gitleaks:v\d+\.\d+\.\d+$/);
  });

  it("runs offline, read-only, redacted, and without inline allow comments", () => {
    const calls: string[][] = [];

    scanTree("tree", "config.toml", runner({}, calls));
    scanHistory("repo", "config.toml", runner({}, calls));

    for (const call of calls) {
      const line = call.join(" ");
      expect(line).toContain("--network none");
      expect(line).toContain(GITLEAKS_IMAGE);
      expect(line).toContain("--redact");
      expect(line).toContain("--ignore-gitleaks-allow");
      expect(
        call.filter((arg) => arg.startsWith("type=bind")).every((arg) => arg.endsWith(",readonly")),
      ).toBe(true);
    }
  });

  it("reports leaks on exit code 1 and a clean scan on 0", () => {
    expect(
      scanTree("tree", "config.toml", runner({ status: 1, stdout: "leaks found: 1" })),
    ).toEqual({
      leaksFound: true,
      output: "leaks found: 1",
    });
    expect(scanTree("tree", "config.toml", runner({ status: 0 })).leaksFound).toBe(false);
  });

  it("fails loudly when gitleaks itself cannot run", () => {
    expect(() =>
      scanTree("tree", "config.toml", runner({ status: 125, stderr: "no such image" })),
    ).toThrow(/gitleaks did not run \(exit 125\)/);
  });

  it("lists tracked and new files but not ignored ones", () => {
    const calls: string[][] = [];

    const files = workingTreeFiles("repo", runner({ stdout: "a.ts\0b/c.ts\0a.ts\0" }, calls));

    expect(files).toEqual(["a.ts", "b/c.ts"]);
    expect(calls[0]).toEqual(
      expect.arrayContaining(["ls-files", "--cached", "--others", "--exclude-standard"]),
    );
  });
});
