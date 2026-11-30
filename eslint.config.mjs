import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

import {
  manifestTypeOnlyConfig,
  moduleBoundaryZones,
} from "./scripts/eslint/module-boundaries.mjs";

const dbMessage = "Use withActor / withAnonymous from core/db.";
const dbPaths = [{ name: "postgres", message: dbMessage }];
const dbPatterns = [
  { group: ["**/db/client", "**/db/client.*", "postgres/*"], message: dbMessage },
];
const supabase = {
  group: ["@supabase/*"],
  message:
    "Supabase is used only in core/auth (server only); use requireUser() / getCurrentUser().",
};

// The logger's core without the server-only marker exists for proxy.ts alone (it runs where
// "server-only" cannot be imported); everything else logs through core/logger.ts (carried over
// from 3b).
const logCore = {
  group: ["**/log-core", "**/log-core.*"],
  message: "Log through @/core/logger; only core/logger.ts and proxy.ts import core/log-core.",
};

const baseUi = {
  group: ["@base-ui/*", "@base-ui/**"],
  message: "Modules use the components of @/core/ui, not Base UI directly (docs/design.md 2.2).",
};

// A Tailwind palette colour utility (`bg-blue-500`, `text-white`, `ring-red-300/50`…), checked in
// string literals and template parts (tests/lint/ui-rules.test.ts).
const paletteClass = String.raw`/(^|[\s:"'\x60])!?(bg|text|border|ring|outline|fill|stroke|from|via|to|divide|placeholder|decoration|shadow|accent|caret)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|black|white)(-\d{2,3})?(\/\d+)?($|[\s"'\x60])/`;
const paletteMessage =
  "Use design tokens (bg-card, text-muted-foreground, text-danger…), not palette colours (docs/design.md 2.2).";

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
    // Supabase only through core/auth (server only, httpOnly cookies, DIRECTRICES 14.3): a
    // Supabase client anywhere else could end up in a browser bundle.
    files: ["**/*.{ts,tsx,mts,cts,js,mjs,cjs,jsx}"],
    ignores: ["core/db/**", "tests/**", "e2e/**", "**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: dbPaths, patterns: [...dbPatterns, supabase, logCore] },
      ],
    },
  },
  {
    // core/db, tests and e2e: only the logger rule.
    files: ["core/db/**/*.{ts,tsx}", "tests/**", "e2e/**", "**/*.test.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: [logCore] }] },
  },
  {
    // Modules build UI from core/ui only, never from the primitive library (docs/design.md 2.2).
    files: ["modules/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: dbPaths, patterns: [...dbPatterns, supabase, baseUi, logCore] },
      ],
    },
  },
  {
    // core/auth, Storage with the secret key (core/storage/store.ts, server only), the Auth admin
    // API of user administration (core/users/auth-admin.ts, server only) and the seed script are
    // the Supabase users; the database rule still applies.
    files: [
      "core/auth/**/*.{ts,tsx}",
      "core/storage/store.ts",
      "core/users/auth-admin.ts",
      "scripts/seed-users.mts",
    ],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { paths: dbPaths, patterns: [...dbPatterns, logCore] }],
    },
  },
  {
    // The two files that may import core/log-core (the rules above, without that pattern).
    files: ["core/logger.ts", "proxy.ts"],
    rules: {
      "no-restricted-imports": ["error", { paths: dbPaths, patterns: [...dbPatterns, supabase] }],
    },
  },
  {
    // Colour only through design tokens (docs/design.md 2.2, 6): no Tailwind palette colours.
    files: ["app/**/*.{ts,tsx}", "core/**/*.{ts,tsx}", "modules/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: `Literal[value=${paletteClass}]`, message: paletteMessage },
        { selector: `TemplateElement[value.raw=${paletteClass}]`, message: paletteMessage },
      ],
    },
  },
  {
    // Tests and CLI helper scripts may print to the console.
    files: ["**/*.test.ts", "**/*.test.tsx", "tests/**", "e2e/**", "scripts/**", "demo/**"],
    rules: { "no-console": "off" },
  },
  // Last: turns off every stylistic rule that Prettier owns, so the two never conflict.
  prettier,
  globalIgnores([
    ".next/**",
    ".next-preview/**",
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
