// Architecture boundaries (DIRECTRICES 1.1, 1.3, 1.8):
// - core/ imports no module and nothing from app/;
// - app/ imports from modules/ only the module list, modules/index.ts;
// - a module imports another module only through its public entry, `api.ts`, or the types in
//   its `manifest.ts` (`import type` only); it never imports app/.
//
// Paths are checked with `import/no-restricted-paths` zones, which resolve the imported file.
// That rule cannot tell type imports from value imports, so the type-only rule for another
// module's manifest is the local rule `woodoo/no-foreign-manifest-value-import`
// (rules/no-foreign-manifest-value-import.mjs).
//
// The per-module zones are generated from the module folders when ESLint starts, so a new
// module is covered without editing this file. tests/fixtures/modules/ holds the fixture
// modules of the module-system tests and follows the same rules.
import { readdirSync } from "node:fs";
import path from "node:path";

import noForeignManifestValueImport from "./rules/no-foreign-manifest-value-import.mjs";

export const moduleRoots = ["modules", "tests/fixtures/modules"];

const messages = {
  core: "The core knows nothing about modules or the app (DIRECTRICES 1.1).",
  app: "The app imports modules only through the module list, modules/index.ts (DIRECTRICES 1.8).",
  module:
    "A module imports another module only through its api.ts or manifest.ts (DIRECTRICES 1.3).",
  moduleApp: "A module never imports the app (DIRECTRICES 1.1).",
};

function moduleFolders(rootDir, moduleRoot) {
  try {
    return readdirSync(path.join(rootDir, moduleRoot), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return []; // no such root yet
  }
}

/** Zones for `import/no-restricted-paths`; paths are relative to `rootDir` (its basePath). */
export function moduleBoundaryZones(rootDir) {
  const zones = [{ target: "./core", from: "./app", message: messages.core }];

  for (const moduleRoot of moduleRoots) {
    const root = `./${moduleRoot}`;
    const folders = moduleFolders(rootDir, moduleRoot);
    const isModuleList = moduleRoot === "modules";

    zones.push(
      { target: "./core", from: root, message: messages.core },
      {
        target: "./app",
        from: root,
        except: isModuleList ? ["./index.ts"] : [],
        message: messages.app,
      },
      { target: root, from: "./app", message: messages.moduleApp },
    );

    for (const folder of folders) {
      const publicEntries = folders
        .filter((other) => other !== folder)
        .flatMap((other) => [`./${other}/api.ts`, `./${other}/manifest.ts`]);
      zones.push({
        target: `${root}/${folder}`,
        from: root,
        except: [`./${folder}`, ...publicEntries],
        message: messages.module,
      });
    }
  }
  return zones;
}

/** The repository's local ESLint plugin. */
export const woodooPlugin = {
  meta: { name: "woodoo" },
  rules: { "no-foreign-manifest-value-import": noForeignManifestValueImport },
};

/** Flat-config block: another module's manifest.ts only with `import type` (DIRECTRICES 1.3). */
export function manifestTypeOnlyConfig(rootDir) {
  return {
    files: ["**/*.{ts,tsx,mts,cts}"],
    plugins: { woodoo: woodooPlugin },
    rules: {
      "woodoo/no-foreign-manifest-value-import": ["error", { rootDir, moduleRoots }],
    },
  };
}
