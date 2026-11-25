// What an undo of a deactivation or reactivation does besides the profile (DIRECTRICES 3.6): the
// undo preview says it plainly. Reactivating (the undo of a deactivation) cannot bring back the
// sessions that ended, and the access keys stay disabled until their owner re-enables them;
// deactivating (the undo of a reactivation) ends the sessions and disables the keys again.
// Registered by the engine on the filter `changes.preview.side_effects`.
import type { FilterCallback } from "../hooks";

import { USER_SUBJECT } from "./service";

export const userUndoEffects: FilterCallback<"changes.preview.side_effects"> = (
  effects,
  target,
) => {
  if (target.kind !== "undo") return effects;
  const added = target.items
    .filter(
      (item) =>
        item.subject === USER_SUBJECT &&
        item.op === "restore" &&
        typeof item.values.is_active === "boolean",
    )
    .map((item) => ({
      messageKey: item.values.is_active ? "users.undo.reactivates" : "users.undo.deactivates",
      subject: USER_SUBJECT,
      ...(item.id ? { recordId: item.id } : {}),
    }));
  return added.length > 0 ? [...effects, ...added] : effects;
};
