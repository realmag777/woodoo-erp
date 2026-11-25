// Runs the minimal seed of every installed module (DIRECTRICES 8.3): `modules/<id>/seed.mts`,
// exporting `seed(tx, { users })`, for each module of the module list that has one, in list order,
// each in its own system transaction. Part of `npm run db:seed` and `npm run db:reset`, after the
// demo users (seeds assign records to them). Local databases only, like the demo users.
// Usage: npm run db:seed-modules
//
// A system job (DIRECTRICES 2.7, 3.4): no acting user, so it runs through withSystem
// ("modules-seed") and is listed in docs/service-role-usage.md; the audit records actor `system`.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { closeDb, withSystem, type Tx } from "@/core/db";
import { logger } from "@/core/logger";
import { modules } from "@/modules";

import { assertDemoSeedTarget } from "./demo-users.mts";

type ModuleSeed = (tx: Tx, context: { users: ReadonlyMap<string, string> }) => Promise<void>;

const root = join(import.meta.dirname, "..", "..");

async function main(): Promise<void> {
  assertDemoSeedTarget(
    { supabaseUrl: process.env.SUPABASE_URL, databaseUrl: process.env.DATABASE_URL },
    process.env.ALLOW_DEMO_SEED,
  );
  for (const manifest of modules) {
    const file = join(root, "modules", manifest.id, "seed.mts");
    if (!existsSync(file)) continue;
    const { seed } = (await import(pathToFileURL(file).href)) as { seed: ModuleSeed };
    await withSystem("modules-seed", async (tx) => {
      const rows = await tx<{ email: string; user_id: string }[]>`
        select lower(u.email) as email, p.user_id::text as user_id
        from app.core_profiles p join auth.users u on u.id = p.user_id
        where p.is_active and u.email like '%@woodoo.test'
      `;
      await seed(tx, { users: new Map(rows.map((row) => [row.email, row.user_id])) });
    });
    logger.info("module seeded", { module: manifest.id });
  }
}

try {
  await main();
} catch (error) {
  logger.error("module seed failed", { error });
  process.exitCode = 1;
} finally {
  await closeDb();
}
