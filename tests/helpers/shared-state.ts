// What a unit test changes that every other test (and the demo) relies on — a role's permission,
// a column of the company settings, a module turned off — is noted in a journal before the change
// and forgotten once the test has put it back. A run that dies in between (killed, crashed, a
// hook that never ran) leaves its notes; the Vitest global setup of the next run puts back exactly
// what they list, and only where the state is still what the test left (tests/global-setup.ts):
// - a role permission: only while its level and source are still the ones the test set;
// - a settings column: only while the row was last written by a system job or a unit-test user
//   (`updated_by`, stamped from auth.uid()), never over a change a real person made since;
// - a module: turned on again only while it is still off.
// One file per note (tests/.state/journal/<uuid>.json, git-ignored), so parallel test files never
// write the same file. Runs never overlap on the one local stand, so the next run's restore never
// races a test that is still going.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type postgres from "postgres";

import { unitTestEmailPattern } from "./stale-users";

export const JOURNAL_DIR = join(process.cwd(), "tests", ".state", "journal");

/** Columns of app.core_settings a test may change (and the restore may write back). */
export const settingsColumns = [
  "company_name",
  "legal_name",
  "tax_id",
  "city",
  "default_language",
  "currency",
  "tax_rates",
  "invoice_series",
  "logo_path",
] as const;
export type SettingsColumn = (typeof settingsColumns)[number];
const jsonColumns = new Set<SettingsColumn>(["tax_rates", "invoice_series"]);

export interface RoleLevel {
  readonly level: string;
  readonly source: string;
}

export type SharedChange =
  | {
      readonly kind: "role";
      readonly role: string;
      readonly subject: string;
      readonly before: RoleLevel;
      readonly set: RoleLevel;
    }
  | { readonly kind: "settings"; readonly before: Partial<Record<SettingsColumn, unknown>> }
  | { readonly kind: "module"; readonly module: string };

/** Notes a change before a test makes it; the function forgets the note once it is put back. */
export function noteSharedChange(change: SharedChange): () => void {
  mkdirSync(JOURNAL_DIR, { recursive: true });
  const file = join(JOURNAL_DIR, `${randomUUID()}.json`);
  writeFileSync(file, JSON.stringify(change));
  return () => rmSync(file, { force: true });
}

/** The notes left in the journal, with their files. */
export function journalEntries(): { file: string; change: SharedChange }[] {
  if (!existsSync(JOURNAL_DIR)) return [];
  return readdirSync(JOURNAL_DIR)
    .filter((name) => name.endsWith(".json"))
    .map((name) => {
      const file = join(JOURNAL_DIR, name);
      return { file, change: JSON.parse(readFileSync(file, "utf8")) as SharedChange };
    });
}

type Sql = postgres.Sql | postgres.TransactionSql;

/** The row's last writer was a system job (no user) or a unit-test user, not a person. */
function writtenByTests(tx: Sql, alias: string) {
  return tx`
    (${tx(alias)}.updated_by is null or exists (
      select 1 from auth.users u
      where u.id = ${tx(alias)}.updated_by and u.email ~ ${unitTestEmailPattern}
    ))
  `;
}

async function restoreOne(tx: Sql, change: SharedChange): Promise<void> {
  switch (change.kind) {
    case "role":
      await tx`
        update app.core_role_permissions
        set level = ${change.before.level}, source = ${change.before.source}
        where role = ${change.role} and subject = ${change.subject}
          and level = ${change.set.level} and source = ${change.set.source}
      `;
      return;
    case "module":
      await tx`
        update app.core_module_state set enabled = true
        where module_id = ${change.module} and not enabled
      `;
      return;
    case "settings": {
      const columns = settingsColumns.filter((column) => column in change.before);
      if (columns.length === 0) return;
      const values = Object.fromEntries(
        columns.map((column) => {
          const value = change.before[column] ?? null;
          return [column, jsonColumns.has(column) ? tx.json(value as never) : value];
        }),
      );
      await tx`
        update app.core_settings s set ${tx(values as Record<string, never>, columns)}
        where s.singleton and ${writtenByTests(tx, "s")}
      `;
      return;
    }
  }
}

/**
 * Puts back what the journal lists (see the file comment), as a system job, then forgets it.
 * Answers how many notes it found.
 */
export async function restoreSharedChanges(sql: postgres.Sql): Promise<number> {
  const entries = journalEntries();
  if (entries.length === 0) return 0;
  await sql.begin(async (tx) => {
    await tx`select set_config('app.actor_type', 'system', true)`;
    for (const { change } of entries) await restoreOne(tx, change);
  });
  for (const { file } of entries) rmSync(file, { force: true });
  return entries.length;
}
