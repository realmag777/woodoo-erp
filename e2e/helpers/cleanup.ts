// Leftovers of e2e runs that crashed before their afterAll (carried over from 2.5): every run tags
// its data with runTag() ("e2e" + 6 hex digits, helpers/users.ts) — in seeded users' e-mails,
// custom field keys and labels. beforeAll removes tagged data older than an hour, so crashed runs
// cannot fill the 50-field cap or the user lists, while the other project's run (desktop and
// mobile run in parallel, minutes apart) is never touched. A system job (audited tables).
import postgres from "postgres";

import { requireEnv } from "./env";

let sql: postgres.Sql | undefined;
function db(): postgres.Sql {
  sql ??= postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 1, onnotice: () => {} });
  return sql;
}

/** A run tag inside a key, a label or an e-mail. */
const tagPattern = "e2e[0-9a-f]{6}";

/**
 * Removes this machine's tagged e2e data older than `maxAge`: an hour from a spec (another run may
 * be going), any age from the global setup (no spec runs yet). Never a demo user: their e-mails
 * carry no run tag.
 */
export async function removeStaleRuns(
  maxAge = "1 hour",
): Promise<{ fields: number; users: number }> {
  const result = await db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    const fields = await tx<{ subject: string; key: string }[]>`
      select subject, key from app.core_custom_fields
      where key ~ ${tagPattern} and created_at <= now() - ${maxAge}::interval
    `;
    for (const { key } of fields.filter((field) => field.subject === "core.user")) {
      await tx`update app.core_profiles set custom = custom - ${key}::text where custom ? ${key}::text`;
    }
    if (fields.length > 0) {
      await tx`
        delete from app.core_custom_fields
        where key in ${tx(fields.map((field) => field.key))}
          and created_at <= now() - ${maxAge}::interval
      `;
    }
    const users = await tx`
      delete from auth.users
      where email ~ ${`^${tagPattern}-`} and created_at <= now() - ${maxAge}::interval
      returning id
    `;
    return { fields: fields.length, users: users.length };
  });
  await sql?.end({ timeout: 5 });
  sql = undefined;
  return result;
}
