// The dashboard's "Recent operations" (docs/design.md 11.6): the last operations the actor may
// see, newest first — who made them (a person, or a key with its owner: agents and integrations
// by their key's name), what kind, how many records, the status. Read as the actor under RLS
// (app.core_operations' policy: their own, or on a model they read), and only for holders of the
// `audit` capability, the people who read the audit log it links to.
import "server-only";

import { withActor, type Actor } from "../db";
import { can } from "../permissions/can";

import type { ActorType } from "./query";
import { AUDIT_CAPABILITY, type OperationSummaryValue } from "./service";

export interface RecentOperation {
  readonly id: string;
  readonly kind: string;
  readonly status: string;
  readonly subject: string;
  readonly summary: OperationSummaryValue | null;
  readonly recordCount: number;
  readonly actorType: ActorType;
  readonly userId: string | null;
  readonly keyName: string | null;
  /** ISO instant. */
  readonly createdAt: string;
}

export interface RecentOperations {
  readonly items: readonly RecentOperation[];
  /** Display names of the people behind the items (app.audit_people). */
  readonly people: ReadonlyMap<string, string>;
}

interface Row {
  id: string;
  kind: string;
  status: string;
  subject: string;
  summary: OperationSummaryValue | null;
  record_count: number;
  actor_type: ActorType;
  user_id: string | null;
  key_name: string | null;
  created_at: string;
}

/** The last `limit` finished operations the actor may see, or null without `audit`. */
export async function recentOperations(actor: Actor, limit = 5): Promise<RecentOperations | null> {
  if (!(await can(actor, AUDIT_CAPABILITY, "write"))) return null;
  return withActor(actor, async (tx) => {
    const rows = await tx<Row[]>`
      select o.id::text, o.kind, o.status, o.subject, o.summary, o.record_count, o.actor_type,
        o.user_id::text, o.key_name, to_jsonb(o.created_at) #>> '{}' as created_at
      from app.core_operations o
      where o.status in ('applied', 'partial', 'undone')
      order by o.created_at desc, o.id
      limit ${Math.max(1, Math.min(limit, 20))}
    `;
    const ids = [...new Set(rows.flatMap((row) => (row.user_id ? [row.user_id] : [])))];
    const people =
      ids.length > 0
        ? await tx<{ user_id: string; display_name: string }[]>`
            select user_id::text, display_name from app.audit_people()
            where user_id = any(${tx.array(ids)}::uuid[])
          `
        : [];
    return {
      items: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        status: row.status,
        subject: row.subject,
        summary: row.summary,
        recordCount: row.record_count,
        actorType: row.actor_type,
        userId: row.user_id,
        keyName: row.key_name,
        createdAt: row.created_at,
      })),
      people: new Map(people.map((person) => [person.user_id, person.display_name])),
    };
  });
}
