// "Deshacer" on a manual stock adjustment (slot `list.inventory.stock_move.columns`, user testing
// round 2 P02): on the moves list and the product's Stock tab, next to the adjustment, while the
// person may undo it (the change-set engine's own rule, `changes.mayUndo`: their own operation or
// the undo right, and not undone yet). The undo writes the opposite move, as from the toast.
import { withActor } from "@/core/db";
import { viewContext } from "@/core/views/format";
import type { ListColumnSlotProps } from "@/core/views/module-page";

import { UndoMoveButton } from "./undo-move-button";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The operation that wrote a manual adjustment (not a document's move, not an undo's). */
async function adjustmentOperation(props: ListColumnSlotProps): Promise<string | null> {
  const row = props.record;
  if (!row || !uuidPattern.test(row.id)) return null;
  const values = row.values;
  if (values.kind !== "adjustment" || values.source_id || values.reverses_move) return null;
  const [found] = await withActor(
    props.actor,
    (tx) => tx<{ operation_id: string | null }[]>`
      select a.operation_id::text as operation_id from app.core_audit_log a
      where a.subject = 'inventory.stock_move' and a.record_id = ${row.id}::uuid
        and a.action = 'insert'
      order by a.id
      limit 1
    `,
  );
  return found?.operation_id ?? null;
}

export default async function MoveUndo(props: ListColumnSlotProps) {
  const context = await viewContext();
  if (props.header) return <span className="sr-only">{context.t("inventory.move.undo")}</span>;
  if (!props.undo) return null;
  const operationId = await adjustmentOperation(props);
  if (!operationId || !(await props.engine.changes.mayUndo(props.actor, operationId))) return null;
  return (
    <UndoMoveButton
      operationId={operationId}
      label={context.t("inventory.move.undo")}
      title={context.t("inventory.move.undoTitle", { reason: props.record?.title ?? "" })}
      previewUndo={props.undo.previewUndo}
      applyUndo={props.undo.applyUndo}
    />
  );
}
