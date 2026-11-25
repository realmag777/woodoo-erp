// The ModelAdapter of notes (`core.note`, app.core_notes), so that writing, editing and deleting
// a note are record service writes like any other — one audited operation each, undone from the
// audit log (DIRECTRICES 1.9, 3.6, 12). Internal only: the notes service resolves mentions and
// checks the record first; the generic form, preview and MCP/REST paths refuse it. The database
// keeps the rest (RLS: read on the note's record; guard: author within 15 minutes, admins delete).
import { z } from "zod";

import type { Tx } from "../db";
import type {
  AdapterRecord,
  FieldValues,
  ModelAdapter,
  ValidationResult,
} from "../records/adapter";

import { MENTIONS_MAX, NOTE_MAX_LENGTH, NOTE_SUBJECT } from "./types";

/** Columns the adapter writes (and undo may restore). */
const ownedColumns = ["subject", "record_id", "body", "mentions", "deleted_at"] as const;

const subjectSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)?$/)
  .max(64)
  .refine((subject) => subject !== NOTE_SUBJECT);
const bodySchema = z
  .string()
  .max(NOTE_MAX_LENGTH * 2)
  .transform((text) => text.replace(/\r\n?/g, "\n").trim())
  .pipe(z.string().min(1).max(NOTE_MAX_LENGTH));
const mentionsSchema = z.array(z.uuid()).max(MENTIONS_MAX);

const createSchema = z.strictObject({
  subject: subjectSchema,
  record_id: z.uuid(),
  body: bodySchema,
  mentions: mentionsSchema,
});
const updateSchema = z.strictObject({ body: bodySchema, mentions: mentionsSchema });

export interface NoteRow {
  readonly id: string;
  readonly subject: string;
  readonly record_id: string;
  readonly body: string;
  readonly mentions: string[];
  readonly deleted_at: string | null;
}

/** The note's title in previews and warnings: the start of its text. */
export function noteTitle(body: string): string {
  const line = body.replace(/\s+/g, " ").trim();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
}

function toRecord(row: NoteRow): AdapterRecord {
  const { id, ...values } = row;
  return { id, values, deleted: row.deleted_at !== null, title: noteTitle(row.body) };
}

function result(parsed: z.ZodSafeParseResult<Record<string, unknown>>): ValidationResult {
  if (parsed.success) return { ok: true, values: parsed.data };
  return {
    ok: false,
    issues: [...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? "values")))].map(
      (field) => ({
        field,
        messageKey: field === "body" ? "timeline.errors.bodyLength" : "validation.invalid",
        ...(field === "body" ? { params: { max: NOTE_MAX_LENGTH } } : {}),
      }),
    ),
  };
}

function owned(values: FieldValues): string[] {
  const columns = Object.keys(values);
  const unknown = columns.filter((column) => !(ownedColumns as readonly string[]).includes(column));
  // A programming error, not input: undo restores only what the audit log recorded.
  if (unknown.length > 0) throw new Error(`core.note does not own ${unknown.join(", ")}`);
  return columns;
}

const selection = (tx: Tx) => tx`
  id::text, subject, record_id::text, body, mentions::text[] as mentions,
  to_jsonb(deleted_at) #>> '{}' as deleted_at
`;

/** One assignment per column, every value bound (mentions as a JSON array, times as text). */
function assignments(tx: Tx, values: FieldValues) {
  const parts = owned(values).map((column) => {
    const value = values[column];
    if (column === "mentions") {
      return tx`mentions = array(select jsonb_array_elements_text(${JSON.stringify(value ?? [])}::text::jsonb)::uuid)`;
    }
    if (column === "deleted_at")
      return tx`deleted_at = ${(value as string | null) ?? null}::timestamptz`;
    if (column === "record_id") return tx`record_id = ${value as string}::uuid`;
    return tx`${tx(column)} = ${value as string}`;
  });
  return parts.reduce((all, part, index) => (index === 0 ? part : tx`${all}, ${part}`));
}

export function createNoteAdapter(): ModelAdapter {
  const one = async (rows: Promise<readonly NoteRow[]>) => {
    const [row] = await rows;
    return row ? toRecord(row) : null;
  };
  return {
    subject: NOTE_SUBJECT,
    internalOnly: true,
    validate(input, mode) {
      return result((mode === "create" ? createSchema : updateSchema).safeParse(input));
    },
    async read(tx, ids, options) {
      if (ids.length === 0) return [];
      const rows = await tx<NoteRow[]>`
        select ${selection(tx)} from app.core_notes
        where id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))::uuid[])
        ${options?.lock ? tx`for update` : tx``}
      `;
      return rows.map(toRecord);
    },
    async insert(tx, values) {
      const parsed = createSchema.parse(values);
      const rows = await tx<NoteRow[]>`
        insert into app.core_notes (subject, record_id, body, mentions)
        values (
          ${parsed.subject}, ${parsed.record_id}::uuid, ${parsed.body},
          array(select jsonb_array_elements_text(${JSON.stringify(parsed.mentions)}::text::jsonb)::uuid)
        )
        returning ${selection(tx)}
      `;
      return toRecord(rows[0] as NoteRow);
    },
    update(tx, id, patch) {
      if (Object.keys(patch).length === 0) {
        return one(
          tx<NoteRow[]>`select ${selection(tx)} from app.core_notes where id = ${id}::uuid`,
        );
      }
      return one(tx<NoteRow[]>`
        update app.core_notes set ${assignments(tx, patch)}
        where id = ${id}::uuid and deleted_at is null
        returning ${selection(tx)}
      `);
    },
    softDelete(tx, id) {
      return one(tx<NoteRow[]>`
        update app.core_notes set deleted_at = now()
        where id = ${id}::uuid and deleted_at is null
        returning ${selection(tx)}
      `);
    },
    restore(tx, id, columns) {
      return one(tx<NoteRow[]>`
        update app.core_notes set ${assignments(tx, columns)}
        where id = ${id}::uuid
        returning ${selection(tx)}
      `);
    },
    // Undo of writing a note deletes it (soft): the guard allows the author within 15 minutes.
    cancelCreate(tx, id) {
      return one(tx<NoteRow[]>`
        update app.core_notes set deleted_at = now()
        where id = ${id}::uuid and deleted_at is null
        returning ${selection(tx)}
      `);
    },
  };
}
