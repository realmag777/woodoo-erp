// The local stack's settings for e2e helpers, from .env.local (written by `npm run env:local`).
// Variables already set in the shell win, like in vitest.config.mts.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

function load(): Record<string, string> {
  const file = join(process.cwd(), ".env.local");
  const fromFile = existsSync(file)
    ? (parseEnv(readFileSync(file, "utf8")) as Record<string, string>)
    : {};
  return { ...fromFile, ...(process.env as Record<string, string>) };
}

const env = load();

export function requireEnv(name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is not set: run \`npm run env:local\``);
  return value;
}

/** Mailpit of the local Supabase stack (supabase/config.toml [local_smtp]). */
export const mailpitUrl = env.MAILPIT_URL ?? "http://127.0.0.1:54324";
