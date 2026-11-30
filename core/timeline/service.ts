// The record timeline and notes on the server (DIRECTRICES 1.9, 2.4, 2.5, 3.6, 12): reads a
// record's audit entries through app.record_timeline_changes (read on that record checked under
// the caller's RLS first; keys get key ∩ role), its notes as the actor under RLS, the names of the
// people involved through app.record_people, and the entries modules add through the filter
// `timeline.entries`; merges them newest first, one page at a time. Writes notes through the
// record service: one operation each, audited, undoable. No copy of change data (12.1).
import "server-only";

import { z } from "zod";

import { withActor, type Actor, type Tx } from "../db";
import type { HookDispatcher } from "../hooks";
import type { ModelRegistry } from "../models/registry";
import { can } from "../permissions/can";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";
import type { RecordService } from "../records/service";

import { auditKey, mergePage, type TimelineCursor } from "./cursor";
import { resolveMentions } from "./mentions";
import { checkModuleEntries, ownedEntries, type ModuleEntry } from "./module-entries";
import {
  MENTIONS_MAX,
  NOTE_MAX_LENGTH,
  NOTE_SUBJECT,
  TIMELINE_PAGE_SIZE,
  timelineFilters,
  type MentionOption,
  type TimelineFilter,
} from "./types";

/** One audit entry of the record (or of one of its child records), as the timeline reads it. */
export interface TimelineChangeRow {
  readonly key: string;
  /** Whose entry: the record's own subject, or a child's (an order line on its order). */
  readonly subject: string;
  readonly at: string;
  readonly id: string;
  readonly operationId: string | null;
  readonly operationKind: string | null;
  readonly operationStatus: string | null;
  readonly operationUndone: boolean;
  readonly action: "insert" | "update" | "delete";
  readonly before: Record<string, unknown> | null;
  readonly after: Record<string, unknown> | null;
  readonly changedFields: readonly string[];
  readonly actorType: "human" | "agent" | "integration" | "system";
  readonly userId: string | null;
  readonly keyName: string | null;
}

/** One note of the record. */
export interface TimelineNoteRow {
  readonly key: string;
  readonly at: string;
  readonly id: string;
  readonly body: string;
  readonly mentions: readonly string[];
  readonly createdBy: string | null;
  readonly createdAt: string;
  readonly edited: boolean;
}

export type TimelineItem =
  | ({ readonly source: "change" } & TimelineChangeRow)
  | ({ readonly source: "note" } & TimelineNoteRow)
  | ({ readonly source: "module" } & ModuleEntry);

export interface TimelineData {
  readonly items: readonly TimelineItem[];
  readonly next: string | null;
  /** Names of the people the page shows (actors, authors, mentioned), by user id. */
  readonly people: ReadonlyMap<string, string>;
  /** Columns the audit of this model (and of its child models) never records (shown nowhere). */
  readonly excluded: readonly string[];
  /** The actor is an administrator in person (may delete any note). */
  readonly admin: boolean;
}

export interface TimelineQuery {
  readonly subject: string;
  readonly recordId: string;
  readonly filter: TimelineFilter;
  readonly cursor: TimelineCursor | null;
  readonly limit?: number;
}

export interface NoteWriteResult {
  readonly operationId: string | null;
  readonly noteId: string;
}

export interface TimelineService {
  /** One page of a record's timeline (read on that record required). */
  page(actor: Actor, query: TimelineQuery): Promise<TimelineData>;
  /** People the actor may mention on that record, by name. */
  mentionable(
    actor: Actor,
    subject: string,
    recordId: string,
    query: string,
  ): Promise<MentionOption[]>;
  createNote(actor: Actor, input: unknown): Promise<NoteWriteResult>;
  updateNote(actor: Actor, noteId: unknown, input: unknown): Promise<NoteWriteResult>;
  deleteNote(actor: Actor, noteId: unknown): Promise<NoteWriteResult>;
}

export interface TimelineServiceDeps {
  readonly models: ModelRegistry;
  readonly records: RecordService;
  readonly hooks: Pick<HookDispatcher, "traceFilters">;
  readonly isAvailable: (subject: string) => boolean;
}

const pickedSchema = z
  .array(z.strictObject({ id: z.uuid(), name: z.string().trim().min(1).max(200) }))
  .max(MENTIONS_MAX * 2);
const bodySchema = z.string().max(NOTE_MAX_LENGTH * 2);

const createSchema = z.strictObject({
  subject: z.string().min(1).max(64),
  recordId: z.uuid(),
  body: bodySchema,
  mentions: pickedSchema,
});
const updateSchema = z.strictObject({ body: bodySchema, mentions: pickedSchema });
const idSchema = z.uuid();
const querySchema = z.string().trim().max(40);

interface ChangeDbRow {
  id: string;
  at: string;
  operation_id: string | null;
  operation_kind: string | null;
  operation_status: string | null;
  operation_undone: boolean | null;
  action: "insert" | "update" | "delete";
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  changed_fields: string[];
  actor_type: TimelineChangeRow["actorType"];
  user_id: string | null;
  key_name: string | null;
  subject: string;
}

interface NoteDbRow {
  id: string;
  at: string;
  body: string;
  mentions: string[];
  created_by: string | null;
  edited: boolean;
}

export function createTimelineService(deps: TimelineServiceDeps): TimelineService {
  const { models, records, hooks, isAvailable } = deps;

  /**
   * The model of a record whose timeline or notes are asked for: known, enabled, with a record
   * page (only those have a timeline; the database checks the same), readable.
   */
  async function requireReadableModel(actor: Actor, subject: string): Promise<void> {
    const definition = subject === NOTE_SUBJECT ? undefined : models.get(subject);
    if (!definition?.recordPath || !isAvailable(subject)) {
      throw new RecordError("not_found", { subject });
    }
    if (!(await can(actor, subject, "read"))) {
      throw new PermissionError("forbidden", { subject, level: "read" });
    }
  }

  async function recordReadable(tx: Tx, subject: string, recordId: string): Promise<boolean> {
    const [row] = await tx<{ ok: boolean }[]>`
      select app.record_readable(${subject}, ${recordId}::uuid) as ok
    `;
    return row?.ok === true;
  }

  async function moduleEntries(query: TimelineQuery): Promise<ModuleEntry[]> {
    const trace = await hooks.traceFilters("timeline.entries", [], {
      model: query.subject,
      recordId: query.recordId,
    });
    return checkModuleEntries(ownedEntries(trace));
  }

  /** The picked people the author may mention on the record, whose "@Name" is in the text. */
  async function mentionIds(
    tx: Tx,
    subject: string,
    recordId: string,
    body: string,
    picked: readonly MentionOption[],
  ): Promise<string[]> {
    const wanted = resolveMentions(body, picked);
    if (wanted.length === 0) return [];
    const allowed = await tx<{ user_id: string }[]>`
      select user_id::text from app.mentionable_people(
        ${subject}, ${recordId}::uuid, null,
        array(select jsonb_array_elements_text(${JSON.stringify(wanted)}::text::jsonb))::uuid[],
        ${MENTIONS_MAX}
      )
    `;
    const ok = new Set(allowed.map((row) => row.user_id));
    // A forged or no longer mentionable id is simply not a mention.
    return wanted.filter((id) => ok.has(id));
  }

  return {
    async page(actor, query) {
      const limit = Math.min(Math.max(query.limit ?? TIMELINE_PAGE_SIZE, 1), 100);
      if (!timelineFilters.includes(query.filter)) throw new RecordError("invalid");
      if (!idSchema.safeParse(query.recordId).success) {
        throw new RecordError("not_found", { subject: query.subject });
      }
      await requireReadableModel(actor, query.subject);
      const { subject, recordId, cursor, filter } = query;

      const read = await withActor(actor, async (tx) => {
        if (!(await recordReadable(tx, subject, recordId))) return null;
        const changes =
          filter === "notes"
            ? []
            : await tx<ChangeDbRow[]>`
                select id::text, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at, operation_id::text,
                  operation_kind, operation_status, operation_undone, action, before, after,
                  changed_fields, actor_type, user_id::text, key_name, subject
                from app.record_timeline_changes(
                  ${subject}, ${recordId}::uuid, ${cursor?.at ?? null}::timestamptz,
                  ${cursor?.key ?? null}, ${limit + 1}
                )
              `;
        const notes =
          filter === "changes"
            ? []
            : await tx<NoteDbRow[]>`
                select id::text, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at, body,
                  mentions::text[] as mentions, created_by::text,
                  updated_at > created_at as edited
                from app.core_notes
                where subject = ${subject} and record_id = ${recordId}::uuid
                  and deleted_at is null
                  and (
                    ${cursor?.at ?? null}::timestamptz is null
                    or (created_at, 'n:' || id::text)
                      < (${cursor?.at ?? null}::timestamptz, ${cursor?.key ?? ""})
                  )
                order by created_at desc, id desc
                limit ${limit + 1}
              `;
        const people = await tx<{ user_id: string; display_name: string }[]>`
          select user_id::text, display_name from app.record_people(${subject}, ${recordId}::uuid)
        `;
        const excluded = await tx<{ columns: string[] }[]>`
          select coalesce(array_agg(distinct c), '{}') as columns
          from app.core_audited_tables t, unnest(t.excluded_columns) as c
          where t.subject = ${subject} or t.parent_subject = ${subject}
        `;
        const [admin] = await tx<{ ok: boolean }[]>`select app.is_admin_person() as ok`;
        return { changes, notes, people, excluded: excluded[0]?.columns ?? [], admin: admin?.ok };
      });
      // Not readable (a wrong id, another's record): nothing to say about it (IDOR).
      if (!read) throw new RecordError("not_found", { subject });

      const changeItems: TimelineItem[] = read.changes.map((row) => ({
        source: "change",
        key: auditKey(row.id),
        subject: row.subject,
        at: row.at,
        id: row.id,
        operationId: row.operation_id,
        operationKind: row.operation_kind,
        operationStatus: row.operation_status,
        operationUndone: row.operation_undone === true,
        action: row.action,
        before: row.before,
        after: row.after,
        changedFields: row.changed_fields,
        actorType: row.actor_type,
        userId: row.user_id,
        keyName: row.key_name,
      }));
      const noteItems: TimelineItem[] = read.notes.map((row) => ({
        source: "note",
        key: `n:${row.id}`,
        at: row.at,
        id: row.id,
        body: row.body,
        mentions: row.mentions,
        createdBy: row.created_by,
        createdAt: row.at,
        edited: row.edited,
      }));
      const moduleItems: TimelineItem[] =
        filter === "notes"
          ? []
          : (await moduleEntries(query)).map((entry) => ({ source: "module", ...entry }));

      const page = mergePage([changeItems, noteItems, moduleItems], limit, cursor);
      return {
        items: page.items,
        next: page.next,
        people: new Map(read.people.map((row) => [row.user_id, row.display_name])),
        excluded: read.excluded,
        admin: read.admin === true,
      };
    },

    async mentionable(actor, subject, recordId, query) {
      const text = querySchema.safeParse(query);
      if (!text.success || !idSchema.safeParse(recordId).success) return [];
      await requireReadableModel(actor, subject);
      const rows = await withActor(
        actor,
        (tx) => tx<{ user_id: string; display_name: string }[]>`
          select user_id::text, display_name
          from app.mentionable_people(${subject}, ${recordId}::uuid, ${text.data}, null, 8)
        `,
      );
      return rows.map((row) => ({ id: row.user_id, name: row.display_name }));
    },

    async createNote(actor, input) {
      const parsed = createSchema.safeParse(input);
      if (!parsed.success) {
        throw new RecordError(
          "invalid",
          { subject: NOTE_SUBJECT },
          {
            issues: [
              {
                field: "body",
                messageKey: "timeline.errors.bodyLength",
                params: { max: NOTE_MAX_LENGTH },
              },
            ],
          },
        );
      }
      const { subject, recordId, body, mentions } = parsed.data;
      await requireReadableModel(actor, subject);
      const ids = await withActor(actor, async (tx) => {
        if (!(await recordReadable(tx, subject, recordId))) return null;
        return mentionIds(tx, subject, recordId, body, mentions);
      });
      if (!ids) throw new RecordError("not_found", { subject });
      const saved = await records.save(
        actor,
        NOTE_SUBJECT,
        { values: { subject, record_id: recordId, body, mentions: ids } },
        { internal: true, summary: { key: "operations.summary.note.added" } },
      );
      return { operationId: saved.operationId, noteId: saved.record.id };
    },

    async updateNote(actor, noteId, input) {
      const id = idSchema.safeParse(noteId);
      const parsed = updateSchema.safeParse(input);
      if (!id.success) throw new RecordError("not_found", { subject: NOTE_SUBJECT });
      if (!parsed.success) {
        throw new RecordError(
          "invalid",
          { subject: NOTE_SUBJECT },
          {
            issues: [
              {
                field: "body",
                messageKey: "timeline.errors.bodyLength",
                params: { max: NOTE_MAX_LENGTH },
              },
            ],
          },
        );
      }
      const ids = await withActor(actor, async (tx) => {
        const [note] = await tx<{ subject: string; record_id: string }[]>`
          select subject, record_id::text from app.core_notes
          where id = ${id.data}::uuid and deleted_at is null
        `;
        if (!note) return null;
        return mentionIds(tx, note.subject, note.record_id, parsed.data.body, parsed.data.mentions);
      });
      if (!ids) throw new RecordError("not_found", { subject: NOTE_SUBJECT });
      const saved = await records.save(
        actor,
        NOTE_SUBJECT,
        { id: id.data, values: { body: parsed.data.body, mentions: ids } },
        { internal: true, summary: { key: "operations.summary.note.edited" } },
      );
      return { operationId: saved.operationId, noteId: id.data };
    },

    async deleteNote(actor, noteId) {
      const id = idSchema.safeParse(noteId);
      if (!id.success) throw new RecordError("not_found", { subject: NOTE_SUBJECT });
      const removed = await records.remove(actor, NOTE_SUBJECT, id.data, {
        internal: true,
        summary: { key: "operations.summary.note.deleted" },
      });
      return { operationId: removed.operationId, noteId: id.data };
    },
  };
}
