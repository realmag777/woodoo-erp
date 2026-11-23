import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  AuditInputError,
  blockingAdvisories,
  judgeAudit,
  parseExceptions,
  TABLE_END,
  TABLE_START,
} from "@/scripts/security/audit-check.mts";

// DIRECTRICES 14.8: high/critical advisories block unless listed in docs/security-exceptions.md.

const report = readFileSync(new URL("./fixtures/npm-audit-report.json", import.meta.url), "utf8");
const TODAY = "2026-11-23";
const parse = (markdown: string) => parseExceptions(markdown, TODAY);

function exceptionsDoc(...rows: string[]): string {
  return [
    "# Security exceptions",
    TABLE_START,
    "| Advisory | Package | Reason | Review by |",
    "| -------- | ------- | ------ | --------- |",
    ...rows,
    TABLE_END,
  ].join("\n");
}

describe("blockingAdvisories", () => {
  it("returns only high and critical advisories, each on its own package", () => {
    const advisories = blockingAdvisories(report);

    expect(advisories).toEqual([
      expect.objectContaining({
        id: "GHSA-2222-3333-4444",
        packageName: "fast-parser",
        severity: "critical",
      }),
      expect.objectContaining({
        id: "GHSA-5555-6666-7777",
        packageName: "web-kit",
        severity: "high",
      }),
    ]);
  });

  it("returns nothing for a clean report", () => {
    expect(blockingAdvisories(JSON.stringify({ vulnerabilities: {} }))).toEqual([]);
  });

  it("fails when npm audit itself failed", () => {
    const failed = JSON.stringify({ error: { code: "ENOTFOUND", summary: "network down" } });

    const refused = JSON.stringify({
      message: "request to registry failed, reason: connect ECONNREFUSED",
      error: { summary: "", detail: "" },
    });

    expect(() => blockingAdvisories(failed)).toThrow(/npm audit failed: network down/);
    expect(() => blockingAdvisories(refused)).toThrow(/npm audit failed: request to registry/);
    expect(() => blockingAdvisories("npm ERR! something")).toThrow(AuditInputError);
    expect(() => blockingAdvisories("{}")).toThrow(/no `vulnerabilities`/);
  });
});

describe("parseExceptions", () => {
  it("reads an empty table", () => {
    expect(parse(exceptionsDoc())).toEqual([]);
  });

  it("reads rows, ignoring backticks around the id", () => {
    const doc = exceptionsDoc(
      "| `GHSA-5555-6666-7777` | web-kit | Not reachable: no redirects | 2027-01-31 |",
    );

    expect(parse(doc)).toEqual([
      {
        id: "GHSA-5555-6666-7777",
        packageName: "web-kit",
        reason: "Not reachable: no redirects",
        reviewBy: "2027-01-31",
      },
    ]);
  });

  it("parses the real docs/security-exceptions.md", () => {
    const real = readFileSync(
      new URL("../../docs/security-exceptions.md", import.meta.url),
      "utf8",
    );

    expect(() => parseExceptions(real, new Date().toISOString().slice(0, 10))).not.toThrow();
  });

  it.each([
    ["a missing id", "| CVE-2026-1 | web-kit | reason | 2027-01-31 |", /not a GHSA advisory id/],
    ["a missing package", "| GHSA-5555-6666-7777 |  | reason | 2027-01-31 |", /package is empty/],
    ["a missing reason", "| GHSA-5555-6666-7777 | web-kit |  | 2027-01-31 |", /reason is empty/],
    ["a bad date", "| GHSA-5555-6666-7777 | web-kit | reason | 31/01/2027 |", /not YYYY-MM-DD/],
    [
      "an impossible date",
      "| GHSA-5555-6666-7777 | web-kit | reason | 2027-02-30 |",
      /not YYYY-MM-DD/,
    ],
  ])("rejects a row with %s", (_case, row, message) => {
    expect(() => parse(exceptionsDoc(row))).toThrow(message);
  });

  it("accepts a review date exactly 90 days ahead and rejects one day more", () => {
    // 2026-11-23 + 90 days = 2027-02-21
    const row = (date: string) => `| GHSA-5555-6666-7777 | web-kit | reason | ${date} |`;

    expect(parse(exceptionsDoc(row("2027-02-21")))).toHaveLength(1);
    expect(() => parse(exceptionsDoc(row("2027-02-22")))).toThrow(
      /more than 90 days ahead \(latest 2027-02-21\)/,
    );
  });

  it("rejects a document without the table markers", () => {
    expect(() => parse("| a | b |")).toThrow(/markers/);
  });
});

describe("judgeAudit", () => {
  const advisories = blockingAdvisories(report);

  it("blocks every high or critical advisory that is not listed", () => {
    const verdict = judgeAudit(advisories, [], TODAY);

    expect(verdict.blocking.map((advisory) => advisory.id)).toEqual([
      "GHSA-2222-3333-4444",
      "GHSA-5555-6666-7777",
    ]);
    expect(verdict.blocking[0]?.problem).toMatch(/not listed/);
  });

  it("accepts listed advisories until and including the review date", () => {
    const exceptions = parse(
      exceptionsDoc(
        "| GHSA-2222-3333-4444 | fast-parser | Build-time only | 2026-11-23 |",
        "| GHSA-5555-6666-7777 | web-kit | No redirects used | 2027-01-31 |",
      ),
    );

    const verdict = judgeAudit(advisories, exceptions, TODAY);

    expect(verdict.blocking).toEqual([]);
    expect(verdict.accepted).toHaveLength(2);
  });

  it("blocks an advisory whose exception has expired", () => {
    const exceptions = parse(
      exceptionsDoc("| GHSA-2222-3333-4444 | fast-parser | Build-time only | 2026-11-22 |"),
    );

    const verdict = judgeAudit(advisories, exceptions, TODAY);

    expect(verdict.blocking).toContainEqual(
      expect.objectContaining({
        id: "GHSA-2222-3333-4444",
        problem: expect.stringMatching(/expired/),
      }),
    );
  });

  it("does not let an exception for one package cover another", () => {
    const exceptions = parse(
      exceptionsDoc("| GHSA-5555-6666-7777 | other-kit | Wrong package | 2027-01-31 |"),
    );

    const verdict = judgeAudit(advisories, exceptions, TODAY);

    expect(verdict.blocking.map((advisory) => advisory.id)).toContain("GHSA-5555-6666-7777");
    expect(verdict.staleExceptions).toEqual(exceptions);
  });
});
