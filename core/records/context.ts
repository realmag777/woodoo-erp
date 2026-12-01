// The context of a write: the open transaction (as the actor, with the operation set), passed
// to event handlers and the outbox through `emit` (DIRECTRICES 1.4), so everything a write
// causes commits or rolls back with it. It also lets a handler, or a module's own service, add
// records to the same operation (`insert`): validated by the model, written under RLS as the
// actor, audited under the operation, with its own `record.<subject>.saved` (DIRECTRICES 1.9).
import "server-only";

import type { Actor, Tx } from "../db";
import type { EmitContext, HookDispatcher, RecordAction } from "../hooks";
import { PermissionError } from "../permissions/errors";
import { canInTransaction } from "../permissions/can";

import {
  requireAdapter,
  requirePublicAdapter,
  type AdapterRecord,
  type AdapterSource,
} from "./adapter";
import { RecordError } from "./errors";

export interface InsertOptions {
  /**
   * A module's own service writing a model whose generic create is off (`operations.create:
   * false`, e.g. stock moves), after its own checks. The database's row policies still decide:
   * no permission is checked here beyond them.
   */
  readonly internal?: boolean;
}

/** Inserts one record into the operation of the context (see WriteContext). */
export type InsertInOperation = (
  subject: string,
  values: unknown,
  options?: InsertOptions,
) => Promise<AdapterRecord>;

// A type alias, not an interface: it must be assignable to EmitContext (an index signature).
export type WriteContext = {
  readonly tx: Tx;
  readonly actor: Actor;
  readonly operationId: string;
  /** Present on contexts the engine builds (record service, change sets, `records.operation`). */
  readonly insert?: InsertInOperation;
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

export interface WriteContextDeps {
  readonly adapters: AdapterSource;
  readonly hooks: HookDispatcher;
}

/** The context of a write in `tx` under `operationId`, with `insert` bound to the engine. */
export function createWriteContext(
  deps: WriteContextDeps,
  tx: Tx,
  actor: Actor,
  operationId: string,
): WriteContext {
  const context: WriteContext = {
    tx,
    actor,
    operationId,
    async insert(subject, values, options = {}) {
      const internal = options.internal === true;
      const adapter = internal
        ? requireAdapter(deps.adapters, subject)
        : requirePublicAdapter(deps.adapters, subject);
      if (!internal) {
        if (adapter.creatable === false) throw new RecordError("unsupported", { subject });
        if (!(await canInTransaction(tx, subject, "write"))) {
          throw new PermissionError("forbidden", { subject, level: "write" });
        }
      }
      const prepared = adapter.prepare ? await adapter.prepare(tx) : {};
      // A module's own insert may set its service-only fields (a delivery note's order).
      const result = adapter.validate(
        values,
        "create",
        undefined,
        internal ? { ...prepared, internal: true } : prepared,
      );
      if (!result.ok) throw new RecordError("invalid", { subject }, { issues: result.issues });
      const record = await adapter.insert(tx, result.values, { internal });
      await emitRecordSaved(deps.hooks, context, subject, record.id, "create");
      return record;
    },
  };
  return context;
}
