// Supabase Auth runs only on the server (DIRECTRICES 2.2, 14.3): no browser client, no public
// Supabase variable, and no client component reaching Supabase code. The built client bundle
// is checked as well, by e2e/client-bundle.spec.ts in the `prod` Playwright project.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..", "..");

function sourceFiles(): string[] {
  const output = execFileSync(
    "git",
    ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8" },
  );
  return output
    .split("\0")
    .filter((file) => /\.(?:[cm]?[jt]s|tsx|jsx)$/.test(file) && existsSync(join(root, file)))
    .filter((file) => !file.startsWith("tests/") && !file.startsWith("e2e/"));
}

const files = sourceFiles().map((file) => ({ file, text: readFileSync(join(root, file), "utf8") }));

// Server-side Supabase code (core/auth modules by file name): importing any of it from a client
// component would bundle it.
const serverAuthModules =
  /from\s+["'](?:@supabase\/[^"']+|(?:[^"']*\/)?(?:supabase|supabase-client|gateway|session|session-store|proxy-session)(?:\.[cm]?[jt]sx?)?)["']/;

describe("no Supabase in the browser", () => {
  it("never creates a browser client", () => {
    expect(files.filter(({ text }) => text.includes("createBrowserClient"))).toEqual([]);
  });

  it("has no public Supabase variable", () => {
    const offenders = files.filter(({ text }) => /NEXT_PUBLIC_[A-Z_]*SUPABASE/.test(text));
    expect(offenders.map(({ file }) => file)).toEqual([]);
    expect(readFileSync(join(root, ".env.example"), "utf8")).not.toMatch(/^NEXT_PUBLIC_/m);
  });

  it("imports no Supabase code in client components", () => {
    const clientFiles = files.filter(({ text }) => /^\s*["']use client["']/m.test(text));
    expect(clientFiles.length).toBeGreaterThan(0);
    const offenders = clientFiles.filter(({ text }) => serverAuthModules.test(text));
    expect(offenders.map(({ file }) => file)).toEqual([]);
  });

  it.each([
    'import { createServerClient } from "@supabase/ssr";',
    'import { createAuthClient } from "../supabase";',
    'import { requireUser } from "@/core/auth/session";',
    'import { createGateway } from "./gateway.ts";',
  ])("recognises %s", (code) => {
    expect(serverAuthModules.test(code)).toBe(true);
  });

  it.each([
    'import { signInAction } from "../actions";',
    'import { emailSchema } from "../schemas";',
  ])("allows %s (server action references and shared schemas)", (code) => {
    expect(serverAuthModules.test(code)).toBe(false);
  });
});
