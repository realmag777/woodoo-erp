import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

import { defineConfig } from "vitest/config";

// .env.local (written by `npm run env:local`) points tests at the local Supabase.
// Variables already set in the shell win over the file.
function localEnv(): Record<string, string> {
  const file = fileURLToPath(new URL("./.env.local", import.meta.url));
  if (!existsSync(file)) return {};
  const fromFile = parseEnv(readFileSync(file, "utf8")) as Record<string, string>;
  const fromShell = Object.fromEntries(
    Object.keys(fromFile)
      .filter((key) => process.env[key] !== undefined)
      .map((key) => [key, process.env[key] as string]),
  );
  return { ...fromFile, ...fromShell };
}

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
      // Tests run server code directly; outside Next.js "server-only" would throw on import.
      "server-only": fileURLToPath(new URL("./node_modules/server-only/empty.js", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["**/*.test.ts", "**/*.test.tsx"],
    exclude: ["node_modules/**", ".next/**", "e2e/**", ".tmp/**"],
    env: localEnv(),
  },
});
