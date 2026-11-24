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
  return withHost({ ...fromFile, ...fromShell }, process.env.LOCAL_SUPABASE_HOST);
}

// Inside a container (Linux test run) the local stack is on the host, not on 127.0.0.1:
// LOCAL_SUPABASE_HOST=host.docker.internal points every local Supabase URL there.
function withHost(env: Record<string, string>, host: string | undefined): Record<string, string> {
  if (!host) return env;
  const local = new Set(["127.0.0.1", "localhost"]);
  const urls = ["SUPABASE_URL", "DATABASE_URL", "DATABASE_DIRECT_URL"];
  return Object.fromEntries(
    Object.entries(env).map(([key, value]) => {
      if (!urls.includes(key) || !URL.canParse(value)) return [key, value];
      const url = new URL(value);
      if (local.has(url.hostname)) url.hostname = host;
      return [key, url.toString()];
    }),
  );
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
    // Integration tests talk to the local Supabase stack in Docker; on a loaded machine (or
    // across the bind mount of the Linux run) a query can take seconds. Pure unit tests finish
    // in milliseconds either way. Three workers keep the pooler (20 backends) from flooding.
    testTimeout: 20_000,
    hookTimeout: 60_000,
    maxWorkers: 3,
    // Writes the permission defaults once before all files (tests/global-setup.ts).
    globalSetup: ["./tests/global-setup.ts"],
  },
});
