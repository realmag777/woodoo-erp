// Writes the permission defaults (idempotent): app.core_permission_subjects mirrors the declared
// subjects; app.core_role_permissions gets the default levels. Rows with source 'override'
// (admin changes in Settings) are never touched while their subject exists; default rows and
// subjects that are no longer declared are removed, and a removed subject's overrides with it. Runs in a system transaction (scripts/db/sync-permissions.mts) because
// there is no acting user.
import type { Tx } from "../db";

import type { PermissionDefaults } from "./defaults";

export interface SyncResult {
  readonly inserted: number;
  readonly updated: number;
  readonly removed: number;
  /** Subjects inserted, changed or removed. */
  readonly subjectsChanged: number;
}

export async function syncRolePermissions(
  tx: Tx,
  defaults: PermissionDefaults,
): Promise<SyncResult> {
  const subjects = tx.json(defaults.subjects.map((subject) => ({ ...subject })));
  const rows = tx.json(defaults.rows.map((row) => ({ ...row })));

  const subjectsUpserted = await tx`
    insert into app.core_permission_subjects as ps (subject, kind, key_allowed, timeline, people)
    select s.subject, s.kind, s."keyAllowed", s.timeline, s.people
    from jsonb_to_recordset(${subjects})
      as s(subject text, kind text, "keyAllowed" boolean, timeline boolean, people boolean)
    on conflict (subject) do update
      set kind = excluded.kind, key_allowed = excluded.key_allowed, timeline = excluded.timeline,
        people = excluded.people
      where (ps.kind, ps.key_allowed, ps.timeline, ps.people)
        is distinct from (excluded.kind, excluded.key_allowed, excluded.timeline, excluded.people)
    returning ps.subject
  `;
  const upserted = await tx<{ inserted: boolean }[]>`
    insert into app.core_role_permissions as rp (role, subject, kind, level, source)
    select r.role, r.subject, r.kind, r.level, 'default'
    from jsonb_to_recordset(${rows}) as r(role text, subject text, kind text, level text)
    on conflict (role, subject) do update
      set kind = excluded.kind, level = excluded.level
      where rp.source = 'default' and (rp.kind, rp.level) is distinct from (excluded.kind, excluded.level)
    returning (xmax = 0) as inserted
  `;

  const removed = await tx`
    delete from app.core_role_permissions rp
    where rp.source = 'default'
      and not exists (
        select 1
        from jsonb_to_recordset(${rows}) as r(role text, subject text)
        where r.role = rp.role and r.subject = rp.subject
      )
  `;

  // Last: a subject no longer declared takes its remaining (override) rows with it.
  const subjectsRemoved = await tx`
    delete from app.core_permission_subjects ps
    where not exists (
      select 1 from jsonb_to_recordset(${subjects}) as s(subject text) where s.subject = ps.subject
    )
  `;

  const inserted = upserted.filter((row) => row.inserted).length;
  return {
    inserted,
    updated: upserted.length - inserted,
    removed: removed.count,
    subjectsChanged: subjectsUpserted.length + subjectsRemoved.count,
  };
}
