// Runs the seed of every installed module and then the demo's history (./module-seeds.mts). Part
// of `npm run db:seed` and `npm run db:reset`, after the demo users (seeds assign records to
// them). Local databases only, like the demo users (ALLOW_DEMO_SEED=1 for a demo deployment).
// Usage: npm run db:seed-modules
import { closeDb } from "@/core/db";
import { logger } from "@/core/logger";

import { assertDemoSeedTarget } from "./demo-users.mts";
import { runModuleSeeds } from "./module-seeds.mts";

try {
  assertDemoSeedTarget(
    { supabaseUrl: process.env.SUPABASE_URL, databaseUrl: process.env.DATABASE_URL },
    process.env.ALLOW_DEMO_SEED,
  );
  await runModuleSeeds();
} catch (error) {
  logger.error("module seed failed", { error });
  process.exitCode = 1;
} finally {
  await closeDb();
}
