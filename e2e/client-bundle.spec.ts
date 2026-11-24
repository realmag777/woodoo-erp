// No Supabase in the browser (DIRECTRICES 2.2, 14.3): the built client code (what browsers
// download from /_next/static) contains neither the Supabase URL or keys nor Supabase library
// code. Runs in the `prod` project, after its fresh `next build`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { requireEnv } from "./helpers/env";

const staticDir = join(process.cwd(), ".next", "static");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

test("the client bundle holds no Supabase URL, key or library code", () => {
  test.skip(test.info().project.name !== "prod", "needs the production build (prod project)");

  const scripts = files(staticDir).filter((file) => /\.(?:js|mjs|css|json|txt)$/.test(file));
  expect(scripts.length).toBeGreaterThan(0);

  const forbidden = [
    requireEnv("SUPABASE_URL"),
    requireEnv("SUPABASE_PUBLISHABLE_KEY"),
    requireEnv("SUPABASE_SECRET_KEY"),
    "sb_publishable_",
    "sb_secret_",
    "@supabase",
    "GoTrueClient",
    "supabase-js",
    "auth-token-code-verifier",
  ];
  const hits = scripts.flatMap((file) => {
    const text = readFileSync(file, "utf8");
    return forbidden
      .filter((needle) => text.includes(needle))
      .map((needle) => `${file}: ${needle}`);
  });
  expect(hits).toEqual([]);
});
