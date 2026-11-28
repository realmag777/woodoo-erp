// Creates or updates the demo users, one per role (supabase/seed-users.json), with their
// profiles. Idempotent: an existing user gets the demo password, display name, role and
// language back. Part of `npm run db:seed` and `npm run db:reset`.
// Usage: npm run db:seed-users      (refuses a non-local SUPABASE_URL unless ALLOW_DEMO_SEED=1)
// DEMO_SEED_PASSWORD, when set, replaces the published demo password (a cloud demo must use it:
// npm run deploy:seed-demo refuses without it).
//
// Privileged on purpose and listed in docs/service-role-usage.md: there is no acting user yet.
// - Supabase Auth admin API with the secret key: creates the accounts (sign-up is disabled);
// - withSystem("demo-users-seed"): writes app.core_profiles (actor type `system`, DIRECTRICES 3.4).
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { closeDb, withSystem } from "@/core/db";
import { logger } from "@/core/logger";

import {
  assertDemoSeedTarget,
  demoPasswordFor,
  readDemoUsers,
  type DemoUsers,
} from "./db/demo-users.mts";

type DemoUser = DemoUsers["users"][number];

async function existingUserIds(admin: SupabaseClient): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    for (const user of data.users) if (user.email) ids.set(user.email.toLowerCase(), user.id);
    if (data.users.length < 1000) return ids;
  }
}

async function upsertAccount(
  admin: SupabaseClient,
  user: DemoUser,
  demoPassword: string,
  existingId: string | undefined,
): Promise<string> {
  const attributes = {
    password: demoPassword,
    email_confirm: true,
    user_metadata: { display_name: user.displayName },
  };
  const { data, error } = existingId
    ? await admin.auth.admin.updateUserById(existingId, attributes)
    : await admin.auth.admin.createUser({ email: user.email, ...attributes });
  if (error || !data.user) throw error ?? new Error("Supabase Auth returned no user");
  return data.user.id;
}

async function main(): Promise<void> {
  const url = process.env.SUPABASE_URL;
  assertDemoSeedTarget(
    { supabaseUrl: url, databaseUrl: process.env.DATABASE_URL },
    process.env.ALLOW_DEMO_SEED,
  );
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secretKey)
    throw new Error("SUPABASE_SECRET_KEY is not set: run `npm run env:local`");

  const config = readDemoUsers();
  const demoPassword = demoPasswordFor(config, process.env.DEMO_SEED_PASSWORD);
  const admin = createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const existing = await existingUserIds(admin);
  const profiles: Array<DemoUser & { userId: string }> = [];
  for (const user of config.users) {
    const userId = await upsertAccount(admin, user, demoPassword, existing.get(user.email));
    profiles.push({ ...user, userId });
  }

  const rows = profiles.map(({ userId, displayName, role, locale }) => ({
    user_id: userId,
    display_name: displayName,
    role,
    locale,
  }));
  await withSystem(
    "demo-users-seed",
    (tx) => tx`
      insert into app.core_profiles (user_id, display_name, role, locale, is_active)
      select r.user_id, r.display_name, r.role, r.locale, true
      from jsonb_to_recordset(${tx.json(rows)})
        as r(user_id uuid, display_name text, role text, locale text)
      on conflict (user_id) do update
        set display_name = excluded.display_name,
            role = excluded.role,
            locale = excluded.locale,
            is_active = true
    `,
  );
  logger.info("demo users seeded", { users: profiles.length, roles: profiles.map((p) => p.role) });
}

try {
  await main();
} catch (error) {
  logger.error("demo users seed failed", { error });
  process.exitCode = 1;
} finally {
  await closeDb();
}
