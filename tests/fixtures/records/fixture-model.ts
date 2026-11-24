// A fixture model for tests of the record service and the change-set engine (stage 2.3): a
// table in schema `app_test` (created by the test, never by a production migration) with RLS
// through app.can like every module table, audited with app.enable_audit, and a hand-written
// ModelAdapter. The model engine (2.4) will generate adapters; this one stands in for it.
import { z } from "zod";

import type { Tx } from "@/core/db";
import type { Role } from "@/core/permissions";
import type {
  AdapterRecord,
  FieldValues,
  ModelAdapter,
  UndoStrategy,
  ValidationResult,
} from "@/core/records";
import { fixtureDb, grantSubject, uniqueSubject } from "@/tests/helpers/db";

const name = /^[a-z][a-z0-9_]*$/;

/** Columns the adapter owns (and may restore). */
const columns = ["name", "qty", "note", "locked", "custom", "deleted_at"] as const;

const fields = {
  name: z.string().trim().min(1).max(100),
  qty: z.number().int().min(0).max(1_000_000),
  note: z.string().max(200).nullable(),
  locked: z.boolean(),
};
const createSchema = z.strictObject({
  name: fields.name,
  qty: fields.qty.optional(),
  note: fields.note.optional(),
  locked: fields.locked.optional(),
});
const updateSchema = createSchema.partial();

interface Row {
  id: string;
  name: string;
  qty: number;
  note: string | null;
  locked: boolean;
  custom: Record<string, unknown>;
  deleted_at: Date | null;
}

function toRecord(row: Row): AdapterRecord {
  const { id, ...values } = row;
  return { id, values, deleted: row.deleted_at !== null, title: row.name };
}

function result(parsed: ReturnType<typeof createSchema.safeParse>): ValidationResult {
  if (parsed.success) {
    // Only the keys the caller sent (a patch stays a patch).
    return {
      ok: true,
      values: Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined)),
    };
  }
  return {
    ok: false,
    issues: parsed.error.issues.map((issue) => ({
      field: String(issue.path[0] ?? "values"),
      messageKey: "validation.invalid",
    })),
  };
}

export interface FixtureAdapterOptions {
  readonly undoStrategy?: (
    record: AdapterRecord,
    before: FieldValues,
    after: FieldValues,
  ) => UndoStrategy;
  /** Makes an update or restore of these records throw (batch failure). */
  readonly failUpdates?: ReadonlySet<string>;
}

export function fixtureAdapter(subject: string, options: FixtureAdapterOptions = {}): ModelAdapter {
  const table = `app_test.${subject}`;
  const one = async (rows: Promise<readonly Row[]>) => {
    const [row] = await rows;
    return row ? toRecord(row) : null;
  };
  return {
    subject,
    validate(input, mode) {
      return result((mode === "create" ? createSchema : updateSchema).safeParse(input) as never);
    },
    async read(tx, ids, readOptions) {
      if (ids.length === 0) return [];
      const rows = await tx<Row[]>`
        select id, name, qty, note, locked, custom, deleted_at from ${tx(table)}
        where id in ${tx(ids)}
        ${readOptions?.lock ? tx`for update` : tx``}
      `;
      return rows.map(toRecord);
    },
    async insert(tx, values) {
      const keys = Object.keys(values).filter((key) =>
        (columns as readonly string[]).includes(key),
      );
      const rows = await tx<Row[]>`
        insert into ${tx(table)} ${tx(values as Record<string, never>, keys)}
        returning id, name, qty, note, locked, custom, deleted_at
      `;
      return toRecord(rows[0] as Row);
    },
    update(tx, id, patch) {
      if (options.failUpdates?.has(id)) throw new Error("injected failure");
      const keys = Object.keys(patch).filter((key) => (columns as readonly string[]).includes(key));
      return one(tx<Row[]>`
        update ${tx(table)} set ${tx(patch as Record<string, never>, keys)}
        where id = ${id} and deleted_at is null
        returning id, name, qty, note, locked, custom, deleted_at
      `);
    },
    softDelete(tx, id) {
      return one(tx<Row[]>`
        update ${tx(table)} set deleted_at = now()
        where id = ${id} and deleted_at is null
        returning id, name, qty, note, locked, custom, deleted_at
      `);
    },
    restore(tx, id, values) {
      if (options.failUpdates?.has(id)) throw new Error("injected failure");
      const unknown = Object.keys(values).filter(
        (key) => !(columns as readonly string[]).includes(key),
      );
      if (unknown.length > 0) throw new Error(`cannot restore ${unknown.join(", ")}`);
      const data = Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
          key,
          key === "custom" ? tx.json(value as never) : value,
        ]),
      );
      return one(tx<Row[]>`
        update ${tx(table)} set ${tx(data as Record<string, never>, Object.keys(data))}
        where id = ${id}
        returning id, name, qty, note, locked, custom, deleted_at
      `);
    },
    lockedReason: (record) => (record.values.locked === true ? "test.locked" : null),
    ...(options.undoStrategy ? { undoStrategy: options.undoStrategy } : {}),
  };
}

export interface FixtureModel {
  readonly subject: string;
  readonly table: string;
  /** Inserts rows directly as a system job (fixture data, audited with actor `system`). */
  seed(rows: readonly { name: string; qty?: number; locked?: boolean }[]): Promise<string[]>;
  /** Reads rows directly (bypassing RLS). */
  rows(ids?: readonly string[]): Promise<Row[]>;
  drop(): Promise<void>;
}

/** Default levels: admin delete, manager write, sales write, warehouse read, readonly none. */
export const defaultLevels: Partial<Record<Role, string>> = {
  admin: "delete",
  manager: "write",
  sales: "write",
  warehouse: "read",
  readonly: "none",
};

/** Creates `app_test.<subject>` with RLS policies through app.can and enables its audit. */
export async function createFixtureModel(
  levels: Partial<Record<Role, string>> = defaultLevels,
): Promise<FixtureModel> {
  const subject = uniqueSubject("t_rec");
  if (!name.test(subject)) throw new Error("bad subject");
  const table = `app_test.${subject}`;
  const sql = fixtureDb();
  await grantSubject(subject, "model", levels);
  // DDL cannot take parameters; the subject is generated above and checked against `name`.
  await sql.unsafe(`
    create table ${table} (
      id uuid primary key default gen_random_uuid(),
      name text not null check (char_length(name) between 1 and 100),
      qty integer not null default 0 check (qty >= 0),
      note text,
      locked boolean not null default false,
      custom jsonb not null default '{}'::jsonb,
      deleted_at timestamptz,
      created_at timestamptz not null default now(),
      created_by uuid,
      updated_at timestamptz not null default now(),
      updated_by uuid
    );
    alter table ${table} enable row level security;
    grant select, insert, update, delete on ${table} to authenticated;
    create policy ${subject}_select on ${table} for select to authenticated
      using (app.can('${subject}', 'read'));
    create policy ${subject}_insert on ${table} for insert to authenticated
      with check (app.can('${subject}', 'write'));
    create policy ${subject}_update on ${table} for update to authenticated
      using (app.can('${subject}', 'write')) with check (app.can('${subject}', 'write'));
    create policy ${subject}_delete on ${table} for delete to authenticated
      using (app.can('${subject}', 'delete'));
    select app.enable_audit('${table}', '${subject}');
  `);
  return {
    subject,
    table,
    async seed(rows) {
      const ids: string[] = [];
      await sql.begin(async (tx) => {
        await tx`select set_config('app.actor_type', 'system', true)`;
        for (const row of rows) {
          const [inserted] = await tx<{ id: string }[]>`
            insert into ${tx(table)} (name, qty, locked)
            values (${row.name}, ${row.qty ?? 0}, ${row.locked ?? false})
            returning id
          `;
          ids.push((inserted as { id: string }).id);
        }
      });
      return ids;
    },
    async rows(ids) {
      return ids
        ? sql<Row[]>`select * from ${sql(table)} where id in ${sql(ids)} order by name`
        : sql<Row[]>`select * from ${sql(table)} order by name`;
    },
    async drop() {
      await sql.unsafe(`drop table if exists ${table}`);
      await sql`delete from app.core_audited_tables where table_name = ${table}`;
    },
  };
}

/** Sets a fixture row's column directly as a system job (simulates another writer). */
export async function systemUpdate(
  table: string,
  id: string,
  values: Readonly<Record<string, string | number | boolean | null>>,
): Promise<void> {
  await fixtureDb().begin(async (tx: Tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    await tx`update ${tx(table)} set ${tx(values as Record<string, never>, Object.keys(values))} where id = ${id}`;
  });
}
