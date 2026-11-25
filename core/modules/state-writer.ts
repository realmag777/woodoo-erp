// Writes a module's enabled state through the record service (DIRECTRICES 1.7, 1.9, 3.6): one
// operation per change, audited as the acting person (subject core.module_state) and undoable
// from the toast. The permission sync gives every installed module its row; a module that has
// none yet (added since the last sync) gets it first, with the state every module without a row
// already has (enabled), so the change itself is always an update that undo can restore.
import "server-only";

import { withActor, type Actor } from "../db";
import type { RecordService } from "../records/service";

import type { ModuleStateChange } from "./state";
import { MODULE_STATE_SUBJECT } from "./state-model";

const summary = (moduleId: string, enabled: boolean) => ({
  key: enabled ? "operations.summary.moduleEnabled" : "operations.summary.moduleDisabled",
  params: { module: moduleId },
});

export async function writeModuleState(
  records: RecordService,
  actor: Actor,
  moduleId: string,
  enabled: boolean,
): Promise<ModuleStateChange> {
  const [row] = await withActor(
    actor,
    (tx) => tx<{ id: string; enabled: boolean }[]>`
      select id, enabled from app.core_module_state where module_id = ${moduleId}
    `,
  );
  let id = row?.id;
  if (!id) {
    // No row: the module is enabled already.
    if (enabled) return { operationId: null };
    const created = await records.insertInternal(
      actor,
      MODULE_STATE_SUBJECT,
      { values: { module_id: moduleId, enabled: true } },
      { summary: { key: "operations.summary.moduleRegistered", params: { module: moduleId } } },
    );
    id = created.record.id;
  }
  const saved = await records.save(
    actor,
    MODULE_STATE_SUBJECT,
    { id, values: { enabled } },
    { summary: summary(moduleId, enabled), internal: true },
  );
  return { operationId: saved.operationId };
}
