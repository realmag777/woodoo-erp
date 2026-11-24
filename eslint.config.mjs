import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

import {
  manifestTypeOnlyConfig,
  moduleBoundaryZones,
} from "./scripts/eslint/module-boundaries.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Server code logs through the logger, never console (DIRECTRICES 7.4).
      "no-console": "error",
      "@typescript-eslint/no-explicit-any": "error",
      // Core / module / app boundaries (DIRECTRICES 1.1, 1.3). The `import` plugin is
      // registered by eslint-config-next.
      "import/no-restricted-paths": [
        "error",
        { basePath: import.meta.dirname, zones: moduleBoundaryZones(import.meta.dirname) },
      ],
    },
  },
  // Another module's manifest.ts only with `import type` (DIRECTRICES 1.3).
  manifestTypeOnlyConfig(import.meta.dirname),
  {
    // The database only through the transactions of core/db (as an actor or anonymous): the raw
    // client and the driver would bypass the actor context and RLS (DIRECTRICES 2.7).
    files: ["**/*.{ts,tsx,mts,cts,js,mjs,cjs,jsx}"],
    ignores: ["core/db/**", "tests/**", "e2e/**", "**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "postgres", message: "Use withActor / withAnonymous from core/db." }],
          patterns: [
            {
              group: ["**/db/client", "**/db/client.*", "postgres/*"],
              message: "Use withActor / withAnonymous from core/db.",
            },
          ],
        },
      ],
    },
  },
  {
    // Tests and CLI helper scripts may print to the console.
    files: ["**/*.test.ts", "**/*.test.tsx", "tests/**", "e2e/**", "scripts/**"],
    rules: { "no-console": "off" },
  },
  // Last: turns off every stylistic rule that Prettier owns, so the two never conflict.
  prettier,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
    "supabase/.temp/**",
    ".tmp/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
