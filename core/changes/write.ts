// Executes one planned write through the model's adapter (inside a batch transaction).
import type { Tx } from "../db";
import type { RecordAction } from "../hooks";
import { requireAdapter, type AdapterRecord, type AdapterSource } from "../records/adapter";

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
      record = await adapter.restore(tx, item.id, item.values);
      break;
    case "cancel_create":
      record = adapter.cancelCreate
        ? await adapter.cancelCreate(tx, item.id)
        : await adapter.softDelete(tx, item.id);
      break;
  }
  return record ? { subject: item.subject, id: record.id, action: actions[item.op] } : null;
}
