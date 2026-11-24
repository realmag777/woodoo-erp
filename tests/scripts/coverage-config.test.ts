// The coverage gate of DIRECTRICES 8.4 as configured in vitest.config.mts: what is measured,
// what is left out, and thresholds that may only go up. Lowering a number or widening the
// exclusions makes this test fail, so such a change cannot pass the checks unnoticed.
import { describe, expect, it } from "vitest";

import config from "@/vitest.config.mts";

/** The floor set by DIRECTRICES 8.4. Raise these together with the config, never lower them. */
const minimum = { lines: 80, statements: 80, functions: 80, branches: 75, perFileLines: 60 };

const coverage = config.test?.coverage;

describe("coverage gate (vitest.config.mts)", () => {
  it("uses the V8 provider", () => {
    expect(coverage?.provider).toBe("v8");
  });

  it("measures the server and logic code of the core and the modules", () => {
    expect(coverage && "include" in coverage ? coverage.include : null).toEqual([
      "core/**/*.ts",
      "modules/**/*.ts",
    ]);
  });

  it("excludes only tests, declarations and fixtures", () => {
    expect(coverage && "exclude" in coverage ? coverage.exclude : null).toEqual([
      "**/*.test.ts",
      "**/*.d.ts",
      "tests/**",
      "**/fixtures/**",
    ]);
  });

  it("keeps the global thresholds at or above the floor", () => {
    const thresholds = coverage?.thresholds ?? {};
    expect(thresholds.lines).toBeGreaterThanOrEqual(minimum.lines);
    expect(thresholds.statements).toBeGreaterThanOrEqual(minimum.statements);
    expect(thresholds.functions).toBeGreaterThanOrEqual(minimum.functions);
    expect(thresholds.branches).toBeGreaterThanOrEqual(minimum.branches);
  });

  it("checks every single file for lines, separately from the global numbers", () => {
    const perFile = coverage?.thresholds?.perFile;
    expect(typeof perFile).toBe("object");
    expect(typeof perFile === "object" ? perFile.lines : 0).toBeGreaterThanOrEqual(
      minimum.perFileLines,
    );
  });

  it("writes the HTML report and the summary to coverage/", () => {
    expect(coverage?.reportsDirectory).toBe("./coverage");
    const configured = coverage?.reporter ?? [];
    const reporters = (Array.isArray(configured) ? configured : [configured]).map((reporter) =>
      Array.isArray(reporter) ? reporter[0] : reporter,
    );
    expect(reporters).toEqual(expect.arrayContaining(["text-summary", "text", "html"]));
  });
});
