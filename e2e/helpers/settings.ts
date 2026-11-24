// The company settings row for e2e tests (stage 2.6a). It is one row shared by every test, and the
// desktop and mobile projects run at the same time against one database: the specs that change
// it take a lock first (a session advisory lock on a direct connection — the pooler runs in
// transaction mode, where session locks do not hold), and put the row back afterwards. Writes
// here are system jobs (the table is audited).
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";

import { requireEnv } from "./env";

/**
 * Removes the logo objects stored since `since` (uploads of this run), except `keep`. Through the
 * Storage API with the secret key, as the app does (core/storage/store.ts).
 */
export async function removeLogosSince(since: Date, keep: unknown): Promise<void> {
  const rows = await db()<{ name: string }[]>`
    select name from storage.objects where bucket_id = 'company' and created_at >= ${since}
  `;
  const names = rows.map((row) => row.name).filter((name) => name !== keep);
  if (names.length === 0) return;
  const storage = createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  }).storage;
  await storage.from("company").remove(names);
}

let direct: postgres.Sql | undefined;
let pooled: postgres.Sql | undefined;

function db(): postgres.Sql {
  pooled ??= postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 1, onnotice: () => {} });
  return pooled;
}

const LOCK_KEY = "woodoo-e2e-settings";

/** Waits until no other run changes the settings row, then holds it until unlockSettings(). */
export async function lockSettings(): Promise<void> {
  direct ??= postgres(requireEnv("DATABASE_DIRECT_URL"), { max: 1, onnotice: () => {} });
  await direct`select pg_advisory_lock(hashtext(${LOCK_KEY}))`;
}

export async function unlockSettings(): Promise<void> {
  if (direct) {
    await direct`select pg_advisory_unlock(hashtext(${LOCK_KEY}))`;
    await direct.end({ timeout: 5 });
  }
  direct = undefined;
  await pooled?.end({ timeout: 5 });
  pooled = undefined;
}

export type SettingsRow = Record<string, unknown>;

export async function readSettingsRow(): Promise<SettingsRow> {
  const [row] = await db()<SettingsRow[]>`select * from app.core_settings where singleton`;
  if (!row) throw new Error("no settings row: run npm run db:reset");
  return row;
}

/** Puts the row back as it was (a system write). */
export async function restoreSettings(row: SettingsRow): Promise<void> {
  await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`
      update app.core_settings set
        company_name = ${row.company_name as string},
        legal_name = ${row.legal_name as string | null},
        tax_id = ${row.tax_id as string | null},
        street = ${row.street as string | null},
        postal_code = ${row.postal_code as string | null},
        city = ${row.city as string | null},
        province = ${row.province as string | null},
        country = ${row.country as string},
        logo_path = ${row.logo_path as string | null},
        default_language = ${row.default_language as string},
        currency = ${row.currency as string},
        tax_rates = ${tx.json(row.tax_rates as never)},
        invoice_series = ${tx.json(row.invoice_series as never)}
      where singleton
    `;
  });
}
