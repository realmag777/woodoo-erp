// The undo of a module toggle follows the registry's rules too (DIRECTRICES 1.7, 3.6): an undo
// that would leave an enabled module with a disabled dependency — disable a module others need,
// or enable one whose dependency is off — is refused at preview, with the reason; an allowed one
// says in its preview which module it turns on or off. Registered by the engine on the filter
// `changes.preview.side_effects`, which runs inside the preview's transaction as the actor.
import "server-only";

import { ChangeError } from "../changes/errors";
import type { Actor, Tx } from "../db";
import type { FilterCallback, PreviewSideEffect } from "../hooks";

import type { ModuleRegistry } from "./registry";
import { MODULE_STATE_SUBJECT } from "./state-model";

export const moduleUndoRefusal = "settings.modules.undoRefused";

export function createModuleUndoEffects(
  modules: Pick<ModuleRegistry<Actor>, "list">,
): FilterCallback<"changes.preview.side_effects"> {
  return async (effects, target, context) => {
    if (target.kind !== "undo") return effects;
    const restores = target.items.filter(
      (item) =>
        item.subject === MODULE_STATE_SUBJECT &&
        item.op === "restore" &&
        item.id !== null &&
        typeof item.values.enabled === "boolean",
    );
    if (restores.length === 0) return effects;
    const tx = context.tx as Tx;
    const rows = await tx<{ id: string; module_id: string }[]>`
      select id::text, module_id from app.core_module_state
      where id = any(${tx.array(restores.map((item) => item.id as string))}::uuid[])
    `;
    const moduleOf = new Map(rows.map((row) => [row.id, row.module_id]));

    const installed = modules.list();
    const wanted = new Map(installed.map((info) => [info.id, info.enabled]));
    const added: PreviewSideEffect[] = [];
    for (const item of restores) {
      const id = moduleOf.get(item.id as string);
      if (!id || !wanted.has(id)) continue;
      const enabled = item.values.enabled as boolean;
      wanted.set(id, enabled);
      added.push({
        messageKey: enabled ? "settings.modules.undoEnables" : "settings.modules.undoDisables",
        params: { module: id },
        subject: MODULE_STATE_SUBJECT,
        recordId: item.id as string,
      });
    }
    // After the undo every enabled module must still have all its dependencies enabled.
    const broken = installed.some(
      (info) =>
        wanted.get(info.id) === true &&
        info.dependencies.some((dependency) => wanted.get(dependency) !== true),
    );
    if (broken) throw new ChangeError("undo_refused", { reason: moduleUndoRefusal });
    return [...effects, ...added];
  };
}
