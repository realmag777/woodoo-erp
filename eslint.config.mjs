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
