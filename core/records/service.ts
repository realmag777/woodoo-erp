// The record service (DIRECTRICES 1.9, 3.6): single-record writes for UI forms and REST single
// writes. Each save or remove is one operation of kind `save` in one transaction as the actor:
// early permission refusal → read → validate (Zod) → lock check (9.2) → write → event
// `record.<subject>.saved` (handlers + outbox, same transaction). The database audits the row
// (trigger) under the operation; no preview — the UI offers Undo afterwards (design.md 13.1).
import "server-only";

import { z } from "zod";

import { withActor, type Actor, type Tx } from "../db";
import type { HookDispatcher } from "../hooks";
import { requirePermission } from "../permissions/can";
import { PermissionError } from "../permissions/errors";

import {
  requireAdapter,
  requirePublicAdapter,
  type AdapterRecord,
  type AdapterSource,
  type ModelAdapter,
  type ValidationContext,
} from "./adapter";
import { createWriteContext, emitRecordSaved, type WriteContext } from "./context";
import { translateWriteError } from "./db-errors";
import { RecordError } from "./errors";
import {
  beginOperation,
  finishOperation,
  type OperationStart,
  type OperationSummary,
} from "./operations";
import { changedEntries } from "./values";

export interface RecordServiceDeps {
  readonly adapters: AdapterSource;
  readonly hooks: HookDispatcher;
}

/** Create (no id) or update (id) one record. `values` is validated by the model. */
export interface SaveInput {
  readonly id?: string;
  readonly values: unknown;
  /**
   * The version of the record the person saw (`AdapterRecord.version`, `RecordRow.version`):
   * an update is refused with RecordError `stale` when the record changed meanwhile, instead
   * of overwriting a colleague's change (stale-write check). Without it, the last write wins.
   */
  readonly expectedVersion?: string;
}

export interface SaveResult {
  /** Null when the save changed nothing (no operation, nothing to undo). */
  readonly operationId: string | null;
  readonly record: AdapterRecord;
  readonly created: boolean;
  readonly changed: boolean;
}

/** How history describes the operation of a save (default: created / updated). */
export interface SaveOptions {
  readonly summary?: OperationSummary;
  /**
   * The core service of a model written only through it (`serviceWrites`, internal-only
   * adapters) saves with this; every other caller is refused such a model. A module's own
   * action saves with it too: fields marked `serviceOnly` (an order's status) are writable.
   */
  readonly internal?: boolean;
}

/** A record of a model whose generic create is off, created by a core service. */
export interface InternalInsertInput {
  /** The record's id when it comes from elsewhere (a profile: its Auth account). */
  readonly id?: string;
  readonly values: unknown;
}

export interface RemoveResult {
  readonly operationId: string;
  readonly record: AdapterRecord;
}

/** A module's own write as one operation (see RecordService.operation). */
export type OperationInput = Pick<OperationStart, "kind" | "subject" | "summary">;

export interface OperationResult<T> {
  readonly operationId: string;
  readonly result: T;
}

export interface RecordService {
  /**
   * Runs a module's own write as one operation (a registered kind, e.g. a stock adjustment): one
   * transaction as the actor, the operation opened (write on `subject` needed) and closed
   * around `fn`, which writes through the context's `insert` (validated, audited, events in
   * the same transaction). An error in `fn` rolls everything back. Undoable like any operation.
   */
  operation<T>(
    actor: Actor,
    start: OperationInput,
    fn: (context: WriteContext) => Promise<T>,
  ): Promise<OperationResult<T>>;
  save(actor: Actor, subject: string, input: SaveInput, options?: SaveOptions): Promise<SaveResult>;
  /**
   * Creates a record of a model whose generic create is off (`operations.create: false`): the
   * profile of a new Auth account (core/users), the state row of a module (core/modules). For
   * core services only, after their own checks; never reachable from form, MCP or REST input.
   * Same rules as `save`: write on the model, validation by the model, one operation, audited.
   */
  insertInternal(
    actor: Actor,
    subject: string,
    input: InternalInsertInput,
    options?: SaveOptions,
  ): Promise<SaveResult>;
  /**
   * A person changes their own record (the one whose id is their user id) without write on the
   * model: only the fields its definition lists in `selfEdit`, one operation of kind
   * `profile_self`, audited as the person, undoable by them. The database keeps it to that row
   * and those columns (operation_begin, the profile guard and the audit trigger).
   */
  saveOwn(actor: Actor, subject: string, values: unknown): Promise<SaveResult>;
  /** Soft delete. `options.internal`: the core service of an internal-only model (notes). */
  remove(actor: Actor, subject: string, id: string, options?: SaveOptions): Promise<RemoveResult>;
}

const saveInputSchema = z.strictObject({
  id: z.uuid().optional(),
  values: z.record(z.string(), z.unknown()),
  expectedVersion: z
    .string()
    .regex(/^[0-9]{1,20}$/)
    .optional(),
});

const idSchema = z.uuid();
const ownValuesSchema = z.record(z.string(), z.unknown());

function invalidInput(subject: string, fields: readonly string[]): RecordError {
  return new RecordError(
    "invalid",
    { subject },
    { issues: fields.map((field) => ({ field, messageKey: "validation.invalid" })) },
  );
}

function validated(
  adapter: ModelAdapter,
  context: ValidationContext,
  values: unknown,
  mode: "create" | "update",
  current?: AdapterRecord,
) {
  const result = adapter.validate(values, mode, current, context);
  if (!result.ok) {
    throw new RecordError("invalid", { subject: adapter.subject }, { issues: result.issues });
  }
  return result.values;
}

async function readCurrent(tx: Tx, adapter: ModelAdapter, id: string): Promise<AdapterRecord> {
  const [current] = await adapter.read(tx, [id], { lock: true });
  // Not visible (RLS) and soft-deleted look the same: nothing to say about records one cannot see.
  if (!current || current.deleted) throw new RecordError("not_found", { subject: adapter.subject });
  return current;
}

/** The stale-write check: the record must still be the version the person saw. */
export function checkVersion(
  subject: string,
  record: Pick<AdapterRecord, "version">,
  expected: string | undefined,
): void {
  if (expected !== undefined && record.version !== expected) {
    throw new RecordError("stale", { subject });
  }
}

function checkUnlocked(adapter: ModelAdapter, record: AdapterRecord): void {
  const reason = adapter.lockedReason?.(record);
  if (reason) throw new RecordError("locked", { subject: adapter.subject, reason });
}

export function createRecordService({ adapters, hooks }: RecordServiceDeps): RecordService {
  async function run<T>(actor: Actor, subject: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await withActor(actor, fn);
    } catch (error) {
      throw translateWriteError(error, subject);
    }
  }

  async function written(
    tx: Tx,
    actor: Actor,
    operationId: string,
    subject: string,
    record: AdapterRecord | null,
    action: "create" | "update" | "delete",
  ): Promise<AdapterRecord> {
    // Visible for reading but refused for writing: the row policy said no.
    if (!record) throw new RecordError("not_found", { subject });
    const context = createWriteContext({ adapters, hooks }, tx, actor, operationId);
    await emitRecordSaved(hooks, context, subject, record.id, action);
    await finishOperation(tx, operationId, "applied");
    return record;
  }

  return {
    async operation(actor, start, fn) {
      await requirePermission(actor, start.subject, "write");
      return run(actor, start.subject, async (tx) => {
        const operationId = await beginOperation(tx, start);
        const context = createWriteContext({ adapters, hooks }, tx, actor, operationId);
        const result = await fn(context);
        await finishOperation(tx, operationId, "applied");
        return { operationId, result };
      });
    },

    async save(actor, subject, input, options = {}) {
      const adapter = options.internal
        ? requireAdapter(adapters, subject)
        : requirePublicAdapter(adapters, subject);
      const parsed = saveInputSchema.safeParse(input);
      if (!parsed.success) {
        throw invalidInput(subject, [
          ...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? "values"))),
        ]);
      }
      const { id, values, expectedVersion } = parsed.data;
      await requirePermission(actor, subject, "write");
      // Append-only (stock moves): a written record never changes.
      if (id !== undefined && adapter.appendOnly) throw new RecordError("unsupported", { subject });

      return run(actor, subject, async (tx) => {
        const prepared = adapter.prepare ? await adapter.prepare(tx) : {};
        const context = options.internal ? { ...prepared, internal: true } : prepared;
        if (id === undefined) {
          const clean = validated(adapter, context, values, "create");
          const operationId = await beginOperation(tx, {
            kind: "save",
            subject,
            summary: options.summary ?? { key: "operations.summary.created", params: { subject } },
          });
          const inserted = await adapter.insert(tx, clean);
          const record = await written(tx, actor, operationId, subject, inserted, "create");
          return { operationId, record, created: true, changed: true };
        }

        const current = await readCurrent(tx, adapter, id);
        checkVersion(subject, current, expectedVersion);
        const clean = validated(adapter, context, values, "update", current);
        checkUnlocked(adapter, current);
        const patch = changedEntries(current.values, clean);
        if (Object.keys(patch).length === 0) {
          return { operationId: null, record: current, created: false, changed: false };
        }
        const operationId = await beginOperation(tx, {
          kind: "save",
          subject,
          summary: options.summary ?? { key: "operations.summary.updated", params: { subject } },
        });
        const updated = await adapter.update(tx, id, patch);
        const record = await written(tx, actor, operationId, subject, updated, "update");
        return { operationId, record, created: false, changed: true };
      });
    },

    async insertInternal(actor, subject, input, options = {}) {
      const adapter = requireAdapter(adapters, subject);
      const id = input.id === undefined ? undefined : idSchema.safeParse(input.id);
      if (id && !id.success) throw invalidInput(subject, ["id"]);
      await requirePermission(actor, subject, "write");

      return run(actor, subject, async (tx) => {
        const context = adapter.prepare ? await adapter.prepare(tx) : {};
        const clean = validated(adapter, context, input.values, "create");
        const operationId = await beginOperation(tx, {
          kind: "save",
          subject,
          summary: options.summary ?? { key: "operations.summary.created", params: { subject } },
        });
        const inserted = await adapter.insert(tx, clean, {
          internal: true,
          ...(id ? { id: id.data } : {}),
        });
        const record = await written(tx, actor, operationId, subject, inserted, "create");
        return { operationId, record, created: true, changed: true };
      });
    },

    async saveOwn(actor, subject, values) {
      const adapter = requirePublicAdapter(adapters, subject);
      const allowed = new Set(adapter.selfFields ?? []);
      // People only, in their own name: an agent or integration key never edits a profile.
      if (actor.kind !== "human" || allowed.size === 0) {
        throw new PermissionError("forbidden", { subject, level: "write" });
      }
      const parsed = ownValuesSchema.safeParse(values);
      if (!parsed.success) throw invalidInput(subject, ["values"]);
      const others = Object.keys(parsed.data).filter((key) => !allowed.has(key));
      if (others.length > 0) throw invalidInput(subject, others);

      return run(actor, subject, async (tx) => {
        const current = await readCurrent(tx, adapter, actor.userId);
        const clean = validated(adapter, {}, parsed.data, "update", current);
        const patch = changedEntries(current.values, clean);
        if (Object.keys(patch).length === 0) {
          return { operationId: null, record: current, created: false, changed: false };
        }
        const operationId = await beginOperation(tx, {
          kind: "profile_self",
          subject,
          summary: { key: "operations.summary.ownProfile", params: { subject } },
        });
        const updated = await adapter.update(tx, actor.userId, patch);
        const record = await written(tx, actor, operationId, subject, updated, "update");
        return { operationId, record, created: false, changed: true };
      });
    },

    async remove(actor, subject, id, options = {}) {
      const adapter = options.internal
        ? requireAdapter(adapters, subject)
        : requirePublicAdapter(adapters, subject);
      if (!idSchema.safeParse(id).success) throw invalidInput(subject, ["id"]);
      await requirePermission(actor, subject, "delete");

      return run(actor, subject, async (tx) => {
        const current = await readCurrent(tx, adapter, id);
        checkUnlocked(adapter, current);
        const operationId = await beginOperation(tx, {
          kind: "save",
          subject,
          summary: options.summary ?? { key: "operations.summary.deleted", params: { subject } },
        });
        const deleted = await adapter.softDelete(tx, id);
        const record = await written(tx, actor, operationId, subject, deleted, "delete");
        return { operationId, record };
      });
    },
  };
}
