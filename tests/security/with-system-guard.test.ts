import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

import { systemJobs } from "@/core/db/transaction";

// withSystem bypasses RLS, so every call site must be listed in docs/service-role-usage.md
// (DIRECTRICES 2.7). Any mention of the name counts — imports under any specifier, re-exports,
// dynamic access — so a new use cannot slip in under another spelling.

const root = join(import.meta.dirname, "..", "..");
const doc = readFileSync(join(root, "docs", "service-role-usage.md"), "utf8");

/** Source files git would commit (tracked plus new, minus ignored). */
function sourceFiles(): string[] {
  const output = execFileSync(
    "git",
    ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8" },
  );
  return [...new Set(output.split("\0").filter(Boolean))].filter(
    (file) => /\.(?:[cm]?[jt]s|tsx|jsx)$/.test(file) && existsSync(join(root, file)),
  );
}

// The definition itself and test code (never shipped) are not uses.
const exempt = (file: string) =>
  file.startsWith("core/db/") ||
  file.startsWith("tests/") ||
  file.startsWith("e2e/") ||
  /\.test\.[cm]?[jt]sx?$/.test(file);

/**
 * The non-exempt source files and their text, read once with bounded concurrency: on the Linux
 * run every read crosses the Docker bind mount, and an unbounded burst stalls on a busy host.
 */
let scanned: Promise<Map<string, string>> | undefined;
function scannedSources(): Promise<Map<string, string>> {
  scanned ??= (async () => {
    const files = sourceFiles().filter((file) => !exempt(file));
    const texts = new Map<string, string>();
    let next = 0;
    const reader = async () => {
      while (next < files.length) {
        const file = files[next++] as string;
        texts.set(file, await readFile(join(root, file), "utf8"));
      }
    };
    await Promise.all(Array.from({ length: 8 }, reader));
    return texts;
  })();
  return scanned;
}

const SCAN_TIMEOUT = 60_000;

/** Files named in the first column of the table, e.g. | `scripts/x.mts` / `main` | … */
function listedFiles(): string[] {
  return doc
    .split("\n")
    .filter((line) => line.startsWith("| `"))
    .map((line) => line.match(/^\| `([^`]+)`/)?.[1] ?? "");
}

describe("withSystem guard", () => {
  it(
    "finds withSystem only in files listed in docs/service-role-usage.md",
    async () => {
      const users = [...(await scannedSources())]
        .filter(([, text]) => text.includes("withSystem"))
        .map(([file]) => file);
      const listed = new Set(listedFiles());

      expect(users.filter((file) => !listed.has(file))).toEqual([]);
    },
    SCAN_TIMEOUT,
  );

  it("lists only files that exist and use withSystem", () => {
    expect(listedFiles().length).toBeGreaterThan(0);
    for (const file of listedFiles()) {
      expect(existsSync(join(root, file)), file).toBe(true);
      expect(readFileSync(join(root, file), "utf8"), file).toContain("withSystem");
    }
  });

  it("lists every system job", () => {
    for (const job of systemJobs) expect(doc).toContain(`\`${job}\``);
  });
});

// The raw client (core/db/client) and the driver (postgres) would bypass withActor and RLS just
// as well, so they are confined to core/db/ too: ESLint no-restricted-imports for static
// imports, this scan for every form (static, dynamic import(), require, re-export).
const rawAccess =
  /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["'](?:postgres(?:\/[^"']*)?|[^"']*\bdb\/client(?:\.[cm]?[jt]sx?)?)["']/;

describe("raw database access guard", () => {
  it(
    "finds the postgres driver and core/db/client only in core/db/ and tests",
    async () => {
      const offenders = [...(await scannedSources())]
        .filter(([, text]) => rawAccess.test(text))
        .map(([file]) => file);
      expect(offenders).toEqual([]);
    },
    SCAN_TIMEOUT,
  );

  it.each([
    'import postgres from "postgres";',
    "const pg = await import('postgres');",
    'const pg = require("postgres");',
    'export { sqlClient } from "@/core/db/client";',
    'import { sqlClient } from "../db/client";',
    'import { sqlClient } from "../../core/db/client.ts";',
    'import { sqlClient } from "../db/client.js";',
    'import { sqlClient } from "@/core/db/client.mjs";',
    "const { sqlClient } = require('../../core/db/client.cjs');",
    'const c = await import("../db/client.mts");',
  ])("recognises %s", (code) => {
    expect(rawAccess.test(code)).toBe(true);
  });

  it.each(['import { withActor } from "@/core/db";', 'import x from "postgres-range";'])(
    "allows %s",
    (code) => {
      expect(rawAccess.test(code)).toBe(false);
    },
  );
});

describe("raw database access lint rule", () => {
  let eslint: ESLint;

  beforeAll(async () => {
    eslint = new ESLint({ cwd: root });
  }, 120_000);

  const errors = async (file: string, code: string) => {
    const [result] = await eslint.lintText(`${code}\nexport {};\n`, {
      filePath: join(root, file),
    });
    return (result?.messages ?? []).filter((m) => m.ruleId === "no-restricted-imports");
  };

  it.each([
    ["core/keys/probe.ts", 'import postgres from "postgres";'],
    ["core/keys/probe.ts", 'import { sqlClient } from "../db/client";'],
    ["app/probe.ts", 'import { sqlClient } from "@/core/db/client";'],
    ["scripts/db/probe.mts", 'import type { Sql } from "postgres";'],
    ["core/keys/probe.ts", 'import { sqlClient } from "../db/client.js";'],
    ["core/keys/probe.ts", 'import { sqlClient } from "../db/client.mjs";'],
    ["app/probe.ts", 'import { sqlClient } from "@/core/db/client.ts";'],
  ])(
    "refuses %s: %s",
    async (file, code) => {
      expect(await errors(file, code)).toHaveLength(1);
    },
    120_000,
  );

  it.each([
    ["core/db/probe.ts", 'import postgres from "postgres";'],
    ["tests/helpers/probe.ts", 'import postgres from "postgres";'],
    ["core/keys/probe.ts", 'import { withActor } from "../db";'],
  ])(
    "allows %s: %s",
    async (file, code) => {
      expect(await errors(file, code)).toHaveLength(0);
    },
    120_000,
  );
});
