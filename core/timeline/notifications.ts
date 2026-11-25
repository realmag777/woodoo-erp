// The notifications bell on the server (DIRECTRICES 2.4, 12.2, 14.1; docs/design.md 11.1): the
// person's own mention notifications through app.my_notifications — the record's readability is
// checked again on every read, and a notification whose record the person may no longer read
// carries no text, no title and no link —, the unread count, "mark as read", and opening one,
// which checks the record once more before giving its address. Only the owner, in person, reads
// or marks their notifications (RLS of app.core_notifications).
import "server-only";

import { z } from "zod";

import { withActor, type Actor } from "../db";
import type { DataService } from "../data/service";
import type { ModelRegistry } from "../models/registry";

import type { NotificationRow, OpenNotificationResult } from "./types";

export type { NotificationRow, OpenNotificationResult };

/** Unread notifications counted at most (the badge shows "9+" from 10). */
export const UNREAD_COUNT_MAX = 100;
/** Notifications the bell lists. */
export const NOTIFICATIONS_LISTED = 20;

export interface NotificationService {
  unreadCount(actor: Actor): Promise<number>;
  list(actor: Actor): Promise<NotificationRow[]>;
  /** Marks these notifications (or all, when `ids` is "all") as read; returns how many. */
  markRead(actor: Actor, ids: unknown): Promise<number>;
  /** The record's address, after checking the record is still readable; marks it read. */
  open(actor: Actor, id: unknown): Promise<OpenNotificationResult>;
}

export interface NotificationServiceDeps {
  readonly models: ModelRegistry;
  readonly data: Pick<DataService, "get">;
  readonly isAvailable: (subject: string) => boolean;
}

interface FeedRow {
  id: string;
  subject: string;
  record_id: string;
  note_id: string;
  actor_name: string | null;
  excerpt: string | null;
  readable: boolean;
  created_at: Date;
  read_at: Date | null;
}

const idSchema = z.uuid();
const idsSchema = z.union([
  z.literal("all"),
  z
    .array(z.uuid())
    .min(1)
    .max(NOTIFICATIONS_LISTED * 5),
]);

/** People only: the bell is a person's (an agent or integration key has none). */
const isPerson = (actor: Actor) => actor.kind === "human";

export function createNotificationService(deps: NotificationServiceDeps): NotificationService {
  const { models, data, isAvailable } = deps;

  /** The record page of a notification, when its model has one and is enabled. */
  function pathOf(subject: string, recordId: string, noteId: string): string | null {
    const model = models.get(subject);
    if (!model?.recordPath || !isAvailable(subject)) return null;
    return `${model.recordPath}/${recordId}?tab=activity#note-${noteId}`;
  }

  return {
    async unreadCount(actor) {
      if (!isPerson(actor)) return 0;
      const [row] = await withActor(
        actor,
        (tx) => tx<{ count: number }[]>`
          select count(*)::int as count from app.my_notifications(true, ${UNREAD_COUNT_MAX})
        `,
      );
      return row?.count ?? 0;
    },

    async list(actor) {
      if (!isPerson(actor)) return [];
      const rows = await withActor(
        actor,
        (tx) => tx<FeedRow[]>`
          select id::text, subject, record_id::text, note_id::text, actor_name, excerpt, readable,
            created_at, read_at
          from app.my_notifications(false, ${NOTIFICATIONS_LISTED})
        `,
      );
      const titles = new Map<string, string | null>();
      await Promise.all(
        rows
          .filter((row) => row.readable && pathOf(row.subject, row.record_id, row.note_id))
          .map(async (row) => {
            const key = `${row.subject}/${row.record_id}`;
            if (titles.has(key)) return;
            titles.set(key, null);
            const found = await data.get(actor, row.subject, row.record_id).catch(() => null);
            titles.set(key, found?.record.title ?? null);
          }),
      );
      return rows.map((row) => {
        const href = row.readable ? pathOf(row.subject, row.record_id, row.note_id) : null;
        return {
          id: row.id,
          subject: row.subject,
          recordId: row.record_id,
          noteId: row.note_id,
          actorName: row.actor_name,
          excerpt: row.readable ? row.excerpt : null,
          readable: row.readable && href !== null,
          title: href ? (titles.get(`${row.subject}/${row.record_id}`) ?? null) : null,
          href,
          createdAt: row.created_at.toISOString(),
          read: row.read_at !== null,
        };
      });
    },

    async markRead(actor, ids) {
      const parsed = idsSchema.safeParse(ids);
      if (!parsed.success || !isPerson(actor)) return 0;
      const result = await withActor(actor, (tx) =>
        parsed.data === "all"
          ? tx`update app.core_notifications set read_at = now() where read_at is null`
          : tx`
              update app.core_notifications set read_at = now()
              where read_at is null
                and id = any(array(select jsonb_array_elements_text(${JSON.stringify(parsed.data)}::text::jsonb))::uuid[])
            `,
      );
      return result.count;
    },

    async open(actor, id) {
      const parsed = idSchema.safeParse(id);
      if (!parsed.success || !isPerson(actor)) return { status: "refused" };
      const found = await withActor(actor, async (tx) => {
        // Own notifications only (RLS): another person's id finds nothing (IDOR).
        const [row] = await tx<{ subject: string; record_id: string; note_id: string }[]>`
          select subject, record_id::text, note_id::text
          from app.core_notifications where id = ${parsed.data}::uuid
        `;
        if (!row) return null;
        await tx`
          update app.core_notifications set read_at = coalesce(read_at, now())
          where id = ${parsed.data}::uuid
        `;
        const [check] = await tx<{ ok: boolean }[]>`
          select app.record_readable(${row.subject}, ${row.record_id}::uuid) as ok
        `;
        return check?.ok ? row : null;
      });
      const href = found ? pathOf(found.subject, found.record_id, found.note_id) : null;
      return href ? { status: "ok", href } : { status: "refused" };
    },
  };
}
