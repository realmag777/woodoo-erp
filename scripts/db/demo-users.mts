// Demo users: reading supabase/seed-users.json and the guard that keeps the seed away from any
// non-local Supabase. Pure functions, unit-tested in tests/scripts/demo-users.test.ts; the seed
// itself is scripts/seed-users.mts.
import { readFileSync } from "node:fs";

import { z } from "zod";

import { locales } from "@/core/i18n/config";
import { roles } from "@/core/permissions/types";

export const demoUsersFile = new URL("../../supabase/seed-users.json", import.meta.url);

export const demoUsersSchema = z.object({
  about: z.string().optional(),
  // Same policy as supabase/config.toml: 12+ characters, letters and digits.
  password: z
    .string()
    .min(12)
    .regex(/[A-Za-z]/)
    .regex(/[0-9]/),
  users: z
    .array(
      z.strictObject({
        email: z.email().toLowerCase(),
        role: z.enum(roles),
        displayName: z.string().trim().min(1).max(120),
        locale: z.enum(locales),
      }),
    )
    .min(1),
});

export type DemoUsers = z.infer<typeof demoUsersSchema>;

export function readDemoUsers(file: URL = demoUsersFile): DemoUsers {
  return demoUsersSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

const localHosts = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

export interface DemoSeedTarget {
  /** SUPABASE_URL: where the accounts are created (Auth admin API). */
  supabaseUrl: string | undefined;
  /** DATABASE_URL: where the profiles are written. */
  databaseUrl: string | undefined;
}

/**
 * Throws unless both targets are a local Supabase (loopback): the Auth API that creates the
 * accounts and the database that gets their profiles. Any other target needs ALLOW_DEMO_SEED=1,
 * so demo accounts with a published password never land in production by accident.
 */
export function assertDemoSeedTarget(target: DemoSeedTarget, allow: string | undefined) {
  const urls: Array<[string, string | undefined]> = [
    ["SUPABASE_URL", target.supabaseUrl],
    ["DATABASE_URL", target.databaseUrl],
  ];
  for (const [name, value] of urls) {
    if (!value || !URL.canParse(value)) {
      throw new Error(`${name} is not set or not a URL: run \`npm run env:local\``);
    }
    const { hostname } = new URL(value);
    if (localHosts.has(hostname) || allow === "1") continue;
    throw new Error(
      `Refusing to seed demo users: ${name} points to ${hostname}, not a local Supabase. Set ALLOW_DEMO_SEED=1 to seed a demo deployment on purpose.`,
    );
  }
}
