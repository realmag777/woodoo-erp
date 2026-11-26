// The queries of the crm dashboard widgets (docs/design.md 11.6), as the actor under RLS with the
// read permission checked first: a widget a person may not read answers nothing.
import "server-only";

import { withActor, type Actor } from "@/core/db";
import { can } from "@/core/permissions/can";

export interface OpenDeals {
  readonly count: number;
  /** Sum of the expected values in cents (EUR). */
  readonly value: number;
}

/** Deals in an open stage (not won, not lost, not deleted): how many, and their value. */
export async function openDeals(actor: Actor): Promise<OpenDeals | null> {
  if (!(await can(actor, "crm.deal", "read"))) return null;
  const [row] = await withActor(
    actor,
    (tx) => tx<{ count: number; value: string }[]>`
      select count(*)::int as count, coalesce(sum(d.expected_value), 0)::text as value
      from app.crm_deals d
      join app.crm_stages s on s.id = d.stage_id
      where d.deleted_at is null and s.kind = 'open'
    `,
  );
  return { count: row?.count ?? 0, value: Number(row?.value ?? 0) };
}

export interface OverdueActivity {
  readonly id: string;
  readonly title: string;
  /** ISO instant. */
  readonly due: string;
}

export interface MyOverdue {
  readonly count: number;
  /** The oldest first, at most `limit`. */
  readonly items: readonly OverdueActivity[];
}

/** The actor's own activities not done and due before `now`. */
export async function myOverdueActivities(
  actor: Actor,
  now: Date = new Date(),
  limit = 5,
): Promise<MyOverdue | null> {
  if (!(await can(actor, "crm.activity", "read"))) return null;
  return withActor(actor, async (tx) => {
    const [total] = await tx<{ count: number }[]>`
      select count(*)::int as count from app.crm_activities
      where assigned_to = ${actor.userId}::uuid and not done and deleted_at is null
        and due_at < ${now.toISOString()}::timestamptz
    `;
    const items = await tx<{ id: string; title: string; due: string }[]>`
      select id::text, title, to_jsonb(due_at) #>> '{}' as due from app.crm_activities
      where assigned_to = ${actor.userId}::uuid and not done and deleted_at is null
        and due_at < ${now.toISOString()}::timestamptz
      order by due_at, id
      limit ${Math.max(1, Math.min(limit, 20))}
    `;
    return { count: total?.count ?? 0, items };
  });
}
