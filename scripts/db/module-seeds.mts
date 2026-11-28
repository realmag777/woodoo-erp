// The module seeds and the demo's history (DIRECTRICES 8.3), as one function: the seed of every
// installed module (`modules/<id>/seed.mts`, exporting `seed(tx, { users })`), in module-list
// order, each in its own system transaction; then the demo's history of operations
// (./demo-history.mts), made through the engine as the demo users and their keys — not as the
// system. Run by scripts/db/seed-modules.mts (`npm run db:seed-modules`) and by the seed's
// idempotency test, against the local stack only (both check the target first).
//
// A system job (DIRECTRICES 2.7, 3.4): no acting user, so the seeds and the lookup of the demo
// users run through withSystem ("modules-seed"), listed in docs/service-role-usage.md; the audit
// records actor `system`.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { withSystem, type Tx } from "@/core/db";
import { createEngine } from "@/core/engine";
import { logger } from "@/core/logger";
import { modules } from "@/modules";

import { seedDemoHistory } from "./demo-history.mts";

type ModuleSeed = (tx: Tx, context: { users: ReadonlyMap<string, string> }) => Promise<void>;

const root = join(import.meta.dirname, "..", "..");

/** The active demo users (…@woodoo.test): id and display name by lower-case e-mail. */
async function demoPeople(tx: Tx) {
  const rows = await tx<{ email: string; user_id: string; display_name: string }[]>`
    select lower(u.email) as email, p.user_id::text as user_id, p.display_name
    from app.core_profiles p join auth.users u on u.id = p.user_id
    where p.is_active and u.email like '%@woodoo.test'
  `;
  return new Map(rows.map((row) => [row.email, { id: row.user_id, name: row.display_name }]));
}

export async function runModuleSeeds(): Promise<void> {
  for (const manifest of modules) {
    const file = join(root, "modules", manifest.id, "seed.mts");
    if (!existsSync(file)) continue;
    const { seed } = (await import(pathToFileURL(file).href)) as { seed: ModuleSeed };
    await withSystem("modules-seed", async (tx) => {
      const people = await demoPeople(tx);
      await seed(tx, { users: new Map([...people].map(([email, person]) => [email, person.id])) });
    });
    logger.info("module seeded", { module: manifest.id });
  }

  const engine = await createEngine(modules);
  await engine.modules.refresh();
  // The history needs the models it touches (a module left out or off: no history to tell).
  const needed = ["crm.contact", "crm.deal", "inventory.product"];
  if (!needed.every((subject) => engine.models.get(subject) && engine.isAvailable(subject))) {
    logger.info("demo history skipped: a module it needs is off");
    return;
  }
  await seedDemoHistory(engine, await withSystem("modules-seed", demoPeople));
}
