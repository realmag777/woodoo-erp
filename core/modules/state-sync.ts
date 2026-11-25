// Gives every installed module its state row (DIRECTRICES 1.7, 3.6), enabled — the state every
// module without a row has already — so turning a module off in Settings is always an update of
// one row, one operation that undo can restore. Existing rows are never changed. Runs in the
// permission sync's system transaction (scripts/db/sync-permissions.mts); the rows are audited
// as written by that system job.
import type { Tx } from "../db";

/** Inserts the missing rows; returns how many were added. */
export async function syncModuleStates(tx: Tx, moduleIds: readonly string[]): Promise<number> {
  if (moduleIds.length === 0) return 0;
  const added = await tx`
    insert into app.core_module_state (module_id, enabled)
    select id, true from unnest(${tx.array([...moduleIds])}::text[]) as id
    on conflict (module_id) do nothing
  `;
  return added.count;
}
