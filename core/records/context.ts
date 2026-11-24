// The context of a write: the open transaction (as the actor, with the operation set), passed
// to event handlers and the outbox through `emit` (DIRECTRICES 1.4), so everything a write
// causes commits or rolls back with it.
import "server-only";

import type { Actor, Tx } from "../db";
import type { EmitContext, HookDispatcher, RecordAction } from "../hooks";

// A type alias, not an interface: it must be assignable to EmitContext (an index signature).
export type WriteContext = {
  readonly tx: Tx;
  readonly actor: Actor;
  readonly operationId: string;
};

export function isWriteContext(context: EmitContext | undefined): context is WriteContext {
  return (
    typeof context?.tx === "function" &&
    typeof context.operationId === "string" &&
    typeof context.actor === "object" &&
    context.actor !== null
  );
}

/** Emits `record.<subject>.saved` for one written record, inside the write transaction. */
export function emitRecordSaved(
  hooks: HookDispatcher,
  context: WriteContext,
  subject: string,
  recordId: string,
  action: RecordAction,
): Promise<void> {
  return hooks.emit(
    `record.${subject}.saved`,
    { subject, recordId, action, operationId: context.operationId },
    context,
  );
}
