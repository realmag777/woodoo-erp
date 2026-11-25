// Data for the timeline e2e tests, written straight into the local database as a system job:
// audit entries of an agent and an integration key (stages 7 and 8 produce real ones), a mention
// written by the system, the role of a user created for the run, and cleanup of the run's notes.
// Never touches seeded demo records or role permissions.
import { randomUUID } from "node:crypto";

import postgres from "postgres";

import { requireEnv } from "./env";

let sql: postgres.Sql | undefined;
function db(): postgres.Sql {
  sql ??= postgres(requireEnv("DATABASE_URL"), { prepare: false, max: 2, onnotice: () => {} });
  return sql;
}

export async function closeTimelineDb(): Promise<void> {
  await sql?.end({ timeout: 5 });
  sql = undefined;
}

async function asSystem<T>(fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return db().begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    return fn(tx);
  }) as Promise<T>;
}

/** Changes the role of a user created for the run (never a demo user). */
export async function setRoleBySystem(userId: string, role: string): Promise<void> {
  await asSystem((tx) => tx`update app.core_profiles set role = ${role} where user_id = ${userId}`);
}

/** A note on a user's record that mentions `mentioned`, written by the system (no author). */
export async function mentionBySystem(recordId: string, mentioned: string): Promise<void> {
  await asSystem(
    (tx) => tx`
      insert into app.core_notes (subject, record_id, body, mentions)
      values ('core.user', ${recordId}::uuid, 'Recordatorio del sistema', array[${mentioned}]::uuid[])
    `,
  );
}

/** Removes the notes of a record (their notifications go with them). */
export async function deleteNotesOf(recordId: string): Promise<void> {
  await asSystem((tx) => tx`delete from app.core_notes where record_id = ${recordId}::uuid`);
}

/**
 * Two applied operations on a user's profile, one by an MCP key ("agent") and one by a REST key
 * ("integration") of `ownerId`, each with its audit entry (display name before → after).
 */
export async function seedKeyActors(
  recordId: string,
  ownerId: string,
  names: { agent: string; integration: string },
): Promise<void> {
  await asSystem(async (tx) => {
    const steps = [
      { type: "agent", key: names.agent, from: "Nombre A", to: "Nombre B" },
      { type: "integration", key: names.integration, from: "Nombre B", to: "Nombre C" },
    ] as const;
    for (const step of steps) {
      const keyId = randomUUID();
      const [operation] = await tx<{ id: string }[]>`
        insert into app.core_operations
          (kind, subject, status, actor_type, user_id, key_id, key_name, applied_at, record_count)
        values ('save', 'core.user', 'applied', ${step.type}, ${ownerId}, ${keyId}, ${step.key},
          now(), 1)
        returning id
      `;
      await tx`
        insert into app.core_audit_log
          (operation_id, subject, table_name, record_id, action, before, after, changed_fields,
           actor_type, user_id, key_id, key_name)
        values (${operation?.id ?? null}, 'core.user', 'app.core_profiles', ${recordId}::uuid,
          'update', ${tx.json({ display_name: step.from })}, ${tx.json({ display_name: step.to })},
          array['display_name'], ${step.type}, ${ownerId}, ${keyId}, ${step.key})
      `;
    }
  });
}
