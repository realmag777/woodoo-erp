// Executes one planned write through the model's adapter (inside a batch transaction).
import type { Tx } from "../db";
import type { RecordAction } from "../hooks";
import { requireAdapter, type AdapterRecord, type AdapterSource } from "../records/adapter";
import { CUSTOM_COLUMN } from "../records/values";

import type { PlannedItem } from "./types";

export interface Written {
  readonly subject: string;
  readonly id: string;
  readonly action: RecordAction;
}

const actions: Record<PlannedItem["op"], RecordAction> = {
  update: "update",
  create: "create",
  delete: "delete",
  restore: "restore",
  cancel_create: "cancel",
  unset_custom: "update",
  restore_custom: "restore",
};

/** Writes `item`; null when the row was not writable for the actor (RLS). */
export async function writeItem(
  tx: Tx,
  adapters: AdapterSource,
  item: PlannedItem,
): Promise<Written | null> {
  const adapter = requireAdapter(adapters, item.subject);
  let record: AdapterRecord | null;
  switch (item.op) {
    case "update":
      record = await adapter.update(tx, item.id, item.patch);
      break;
    case "create":
      record = await adapter.insert(tx, item.values);
      break;
    case "delete":
      record = await adapter.softDelete(tx, item.id);
      break;
    case "restore":
    case "restore_custom":
      record = await adapter.restore(tx, item.id, item.values);
      break;
    case "cancel_create":
      record = adapter.cancelCreate
        ? await adapter.cancelCreate(tx, item.id)
        : await adapter.softDelete(tx, item.id);
      break;
    case "unset_custom":
      // A per-key patch of `custom` with every key set to null removes those values.
      record = await adapter.restore(tx, item.id, {
        [CUSTOM_COLUMN]: Object.fromEntries(item.keys.map((key) => [key, null])),
      });
      break;
  }
  return record ? { subject: item.subject, id: record.id, action: actions[item.op] } : null;
}
