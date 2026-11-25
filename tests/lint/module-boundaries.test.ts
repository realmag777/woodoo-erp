// Architecture boundaries are enforced by lint (DIRECTRICES 1.1, 1.3, 1.8). Each snippet is
// linted with the repository's real ESLint config as if it were the given file. Path zones
// resolve real files (fixture modules in tests/fixtures/modules/); the manifest rule resolves
// specifiers without the file system, so it is also probed with modules that do not exist
// (modules/zz_a, modules/zz_b).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { moduleBoundaryZones } from "@/scripts/eslint/module-boundaries.mjs";

const root = process.cwd();
const rules = ["import/no-restricted-paths", "woodoo/no-foreign-manifest-value-import"];
const fixtures = "tests/fixtures/modules";
const zzB = "modules/zz_b/x.ts";

let eslint: ESLint;

// The first lint loads the config, parsers and resolvers: slow, so it runs here once.
beforeAll(async () => {
  eslint = new ESLint({ cwd: root });
  await eslint.lintText("export {};\n", { filePath: path.join(root, "core/warmup.ts") });
}, 120_000);

async function boundaryErrors(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(`${code}\nexport {};\n`, {
    filePath: path.join(root, filePath),
  });
  return (result?.messages ?? [])
    .filter((m) => rules.includes(m.ruleId ?? ""))
    .map((m) => m.message);
}

const forbidden: Array<[string, string, string]> = [
  ["core imports the module list", "core/hooks/probe.ts", 'import { modules } from "@/modules";'],
  [
    "core imports a module's public API",
    "core/modules/probe.ts",
    `import { fixtureAlphaApi } from "@/${fixtures}/fixture_alpha/api";`,
  ],
  ["core imports the app", "core/probe.ts", 'import RootLayout from "../app/layout";'],
  [
    "the app imports a module's internals",
    "app/probe.tsx",
    `import { greet } from "@/${fixtures}/fixture_alpha/internal";`,
  ],
  [
    "a module imports another module's internals (relative path)",
    `${fixtures}/fixture_beta/probe.ts`,
    'import { greet } from "../fixture_alpha/internal";',
  ],
  [
    "a module imports another module's internals (alias path)",
    `${fixtures}/fixture_gamma/probe.ts`,
    `import { BetaMenuItem } from "@/${fixtures}/fixture_beta/components";`,
  ],
  [
    "a module re-exports another module's internals",
    `${fixtures}/fixture_beta/probe.ts`,
    'export { greet } from "../fixture_alpha/internal";',
  ],
  [
    "a module loads another module's internals lazily",
    `${fixtures}/fixture_beta/probe.ts`,
    'export const load = () => import("../fixture_alpha/internal");',
  ],
  [
    "a module imports the app",
    `${fixtures}/fixture_beta/probe.ts`,
    'import RootLayout from "@/app/layout";',
  ],
  // Another module's manifest as a value, however the specifier is spelled.
  [
    "a module imports another module's manifest as a value",
    `${fixtures}/fixture_beta/probe.ts`,
    'import { fixtureAlpha } from "../fixture_alpha/manifest";\nexport const used = fixtureAlpha;',
  ],
  [
    "a manifest value import goes through the alias path with a .ts extension",
    `${fixtures}/fixture_gamma/probe.ts`,
    `import { fixtureBeta } from "@/${fixtures}/fixture_beta/manifest.ts";\nexport const used = fixtureBeta;`,
  ],
  [
    "a manifest value import is spelled with ./",
    zzB,
    'import { zzA } from "../zz_a/./manifest";\nexport const used = zzA;',
  ],
  [
    "a manifest value import is spelled with .js",
    zzB,
    'import { zzA } from "../zz_a/manifest.js";\nexport const used = zzA;',
  ],
  [
    "a manifest value import is spelled with //",
    zzB,
    'import { zzA } from "../zz_a//manifest";\nexport const used = zzA;',
  ],
  [
    "a manifest value import is spelled with ../ detours and /index",
    zzB,
    'import { zzA } from "../zz_b/../zz_a/manifest/index.mts";\nexport const used = zzA;',
  ],
  [
    "a manifest is loaded with dynamic import()",
    zzB,
    'export const lazy = () => import("../zz_a/manifest");',
  ],
  [
    "a manifest is loaded with a template-literal dynamic import()",
    zzB,
    "export const lazy = () => import(`@/modules/zz_a/manifest`);",
  ],
  [
    "a manifest is loaded with require()",
    zzB,
    'export const loaded = require("@/modules/zz_a/manifest.ts");',
  ],
  [
    "a manifest is loaded with import = require()",
    zzB,
    'import zzA = require("../zz_a/manifest");\nexport const used = zzA;',
  ],
  ["a manifest is imported for its side effects", zzB, 'import "../zz_a/manifest";'],
  [
    "a module re-exports another module's manifest as a value",
    zzB,
    'export { zzA } from "../zz_a/manifest";',
  ],
  [
    "a module re-exports all of another module's manifest",
    zzB,
    'export * from "../zz_a/manifest";',
  ],
  [
    "a type and a value are imported from another module's manifest together",
    zzB,
    'import { type ZzA, zzA } from "../zz_a/manifest";\nexport const used: ZzA = zzA;',
  ],
];

const allowed: Array<[string, string, string]> = [
  [
    "a module imports another module's api.ts, and its manifest.ts with import type",
    `${fixtures}/fixture_gamma/probe.ts`,
    'import { fixtureAlphaApi } from "../fixture_alpha/api";\nimport type { fixtureAlpha } from "../fixture_alpha/manifest";\nexport const used = fixtureAlphaApi;\nexport type Used = typeof fixtureAlpha;',
  ],
  [
    "a manifest is imported with inline type specifiers only",
    zzB,
    'import { type zzA, type ZzA } from "../zz_a/./manifest.js";\nexport type Used = [typeof zzA, ZzA];',
  ],
  [
    "a module re-exports another module's manifest types (alias path)",
    `${fixtures}/fixture_gamma/probe.ts`,
    `export type { fixtureBeta } from "@/${fixtures}/fixture_beta/manifest";`,
  ],
  ["a module re-exports all types of a manifest", zzB, 'export type * from "../zz_a/manifest";'],
  [
    "a manifest is used in a type query",
    zzB,
    'export type ZzA = typeof import("../zz_a/manifest");',
  ],
  [
    "a module imports its own manifest as a value",
    `${fixtures}/fixture_alpha/probe.ts`,
    'import { fixtureAlpha } from "./manifest";\nexport const used = fixtureAlpha;',
  ],
  [
    "a module loads its own manifest through the alias path",
    zzB,
    'export const own = () => import("@/modules/zz_b/manifest");',
  ],
  [
    "the module list imports manifests as values",
    "modules/index.ts",
    'import { zzA } from "./zz_a/manifest";\nexport const used = [zzA];',
  ],
  [
    "a module imports a file that is only named like a manifest",
    zzB,
    'import { x } from "../zz_a/manifest_helpers";\nimport { y } from "../zz_a/sub/manifest";\nexport const used = [x, y];',
  ],
  [
    "a module imports its own internals and the core",
    `${fixtures}/fixture_alpha/probe.ts`,
    'import { greet } from "./internal";\nimport { defineModule } from "@/core/modules";\nexport const used = [greet, defineModule];',
  ],
  [
    "the app imports the core and the module list",
    "app/probe.tsx",
    'import { modules } from "@/modules";\nimport { createHooks } from "@/core/hooks";\nexport const used = [modules, createHooks];',
  ],
];

// Each lint resolves imports through the TypeScript resolver: slower on a loaded machine.
describe("architecture boundaries in lint", { timeout: 30_000 }, () => {
  it.each(forbidden)("fails when %s", async (_title, filePath, code) => {
    expect(await boundaryErrors(filePath, code)).toEqual([
      expect.stringMatching(/DIRECTRICES 1\.[138]/),
    ]);
  });

  it.each(allowed)("passes when %s", async (_title, filePath, code) => {
    expect(await boundaryErrors(filePath, code)).toEqual([]);
  });
});

describe("boundary zones", () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "woodoo-zones-"));
    for (const folder of ["modules/contacts", "modules/sales"]) {
      mkdirSync(path.join(dir, folder), { recursive: true });
    }
    writeFileSync(path.join(dir, "modules", "index.ts"), "export {};\n");
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("covers every module folder without editing the config (DIRECTRICES 1.8)", () => {
    const zones = moduleBoundaryZones(dir);

    expect(zones).toContainEqual(
      expect.objectContaining({
        target: "./modules/contacts",
        from: "./modules",
        except: ["./contacts", "./sales/api.ts", "./sales/manifest.ts"],
      }),
    );
    expect(zones).toContainEqual(
      expect.objectContaining({
        target: "./modules/sales",
        from: "./modules",
        except: ["./sales", "./contacts/api.ts", "./contacts/manifest.ts"],
      }),
    );
    expect(zones).toContainEqual(
      expect.objectContaining({ target: "./app", from: "./modules", except: ["./index.ts"] }),
    );
    expect(zones).toContainEqual(expect.objectContaining({ target: "./core", from: "./modules" }));
  });
});
