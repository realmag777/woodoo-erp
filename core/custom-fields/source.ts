// The Postgres CustomFieldSource (port of core/models/resolver): the active custom fields of a
// model, read from app.core_custom_fields as the actor, so Row Level Security decides who sees
// which definitions (read on the model). No cache of its own: the schema resolver caches the
// schema per request and rebuilds it after `invalidate` (DIRECTRICES 1.6).
import { withActor, type Actor, type Tx } from "../db";
import { sql } from "../fields/sql";
import { runQuery } from "../models/query";
import type { CustomFieldDef, CustomFieldSource } from "../models/resolver";

import { toFieldDef, type DefinitionColumns } from "./definition";

/** Active fields: not archived, not deleted; in their configured order. */
export async function activeFieldsIn(tx: Tx, subject: string): Promise<CustomFieldDef[]> {
  const rows = await runQuery<DefinitionColumns>(
    tx,
    sql`select subject, key, type, labels, help, required, default_value, options,
        show_in_list, searchable, position
      from app.core_custom_fields
      where subject = ${subject} and archived_at is null and deleted_at is null
      order by position, key`,
  );
  return rows.map((row) =>
    toFieldDef({
      key: row.key,
      type: row.type,
      labels: row.labels,
      help: row.help,
      required: row.required,
      defaultValue: row.default_value,
      options: row.options,
      showInList: row.show_in_list,
      searchable: row.searchable,
    }),
  );
}

export function createPostgresCustomFieldSource(): CustomFieldSource {
  return {
    fieldsOf: (subject: string, actor: Actor) =>
      withActor(actor, (tx) => activeFieldsIn(tx, subject)),
    fieldsIn: activeFieldsIn,
  };
}
