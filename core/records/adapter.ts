// The model adapter port (DIRECTRICES 1.6, 1.9): what the record service and the change-set
// engine need from a model. The model engine (2.4) generates one adapter per model definition;
// tests use hand-written fixture adapters. Every method runs inside the caller's transaction,
// which runs as the actor under Row Level Security, so an adapter never decides permissions.
import type { ChangeSetInput } from "../changes/types";
import type { Tx } from "../db";
import type { ErrorParams } from "../errors";
import type { ChoiceOption, ResolvedField } from "../fields/types";
import { isSubject } from "../models/subject";

import { RecordError } from "./errors";

/**
 * Stored values keyed by column name (custom fields live inside the `custom` column). The
 * audit log stores rows the same way, so undo writes back exactly what it read. In the values
 * of `update` and `restore`, `custom` is a per-key patch: a key set to null is removed, keys not
 * named stay as they are (records/values.ts).
 */
export type FieldValues = Readonly<Record<string, unknown>>;

/** One record as an adapter reads it. Soft-deleted records are returned with `deleted`. */
export interface AdapterRecord {
  readonly id: string;
  readonly values: FieldValues;
  readonly deleted: boolean;
  /** Short display name for previews and warnings (e.g. the record's title field). */
  readonly title?: string;
  /**
   * The record's version: changes on every write of it (generated adapters: `updated_at` in
   * microseconds). A save that carries the version the person saw is refused when it differs
   * (stale-write check, `SaveInput.expectedVersion`).
   */
  readonly version?: string;
}

export type ValidationMode = "create" | "update";

/**
 * What validation needs besides the input, loaded once per transaction by `prepare` (e.g. the
 * model's active custom fields, read as the actor).
 */
export interface ValidationContext {
  readonly customFields?: readonly ResolvedField[];
  /** Options of built-in choice fields that take them from a source (`optionsFrom`), by key. */
  readonly sourcedOptions?: ReadonlyMap<string, readonly ChoiceOption[]>;
  /**
   * The input is in stored form — keyed by column, as `validate` returned it (a planned change
   * checked again at apply) — instead of by field key: a field with its own column (a relation
   * such as `contact` → `contact_id`) is read under its column.
   */
  readonly stored?: boolean;
  /**
   * Built-in field keys the actor may not see (`visibleTo`), checked in the write's transaction:
   * a field hidden from the actor is not writable either (the resolver leaves it out of every
   * surface; the adapter refuses it as `notWritable`).
   */
  readonly hiddenFields?: ReadonlySet<string>;
  /**
   * The write comes from a module's own action (a save with `internal`, a change set of the
   * module's own kind, an undo): fields marked `serviceOnly` are writable too.
   */
  readonly internal?: boolean;
}

/** A field-level validation problem: an i18n key, never a raw message (DIRECTRICES 2.5, 4.1). */
export interface FieldIssue {
  readonly field: string;
  readonly messageKey: string;
  readonly params?: ErrorParams;
}

export type ValidationResult =
  | { readonly ok: true; readonly values: FieldValues }
  | { readonly ok: false; readonly issues: readonly FieldIssue[] };

/**
 * How undo treats one record of an operation (DIRECTRICES 3.6):
 * - "restore": write the before-values back (the default);
 * - compensate: apply this change set instead (e.g. a compensating stock move, 3.5);
 * - refuse: the whole undo is refused with this i18n key (e.g. an issued invoice, 9.2).
 */
export type UndoStrategy =
  "restore" | { readonly compensate: ChangeSetInput } | { readonly refuse: string };

/** What an undo strategy is told besides the record and its values. */
export interface UndoStrategyContext {
  /** The operation being undone (compensating records link to it). */
  readonly operationId: string;
  /** `insert`: the operation created the record (`before` is empty). */
  readonly action: "insert" | "update";
}

export interface ModelAdapter {
  /** Permission and audit subject of the model: `<module>.<model>` (core/models/subject). */
  readonly subject: string;
  /**
   * Validates user input with the model's Zod schema. "create" checks required fields;
   * "update" checks a partial patch (with the current record for cross-field rules).
   * Returns only known fields, normalised. `context` comes from `prepare` in the same
   * transaction; without it the adapter validates its built-in fields only.
   */
  validate(
    input: unknown,
    mode: ValidationMode,
    current?: AdapterRecord,
    context?: ValidationContext,
  ): ValidationResult;
  /** Loads what `validate` needs, in the caller's transaction (as the actor). */
  prepare?(tx: Tx): Promise<ValidationContext>;
  /**
   * Written only through its own core service (custom field definitions): the generic record
   * service and change-set preview refuse it; previews that service builds, apply and undo
   * accept it.
   */
  readonly internalOnly?: boolean;
  /**
   * Field keys a person may change on their own record (id = their user id) without write on
   * the model: the record service's `saveOwn` (model definition `selfEdit`).
   */
  readonly selfFields?: readonly string[];
  /** The records with these ids the actor can see; `lock` takes row locks (FOR UPDATE). */
  read(
    tx: Tx,
    ids: readonly string[],
    options?: { readonly lock?: boolean },
  ): Promise<readonly AdapterRecord[]>;
  /**
   * Inserts a record. `options.internal` (core services only, after their own checks) also
   * inserts into a model whose generic create is off, with the record's id when it comes from
   * elsewhere (`options.id`, e.g. a profile's Auth account).
   */
  insert(
    tx: Tx,
    values: FieldValues,
    options?: { readonly id?: string; readonly internal?: boolean },
  ): Promise<AdapterRecord>;
  /** Null when the row is not visible or not writable for the actor. */
  update(tx: Tx, id: string, patch: FieldValues): Promise<AdapterRecord | null>;
  /** Sets `deleted_at` (models soft-delete; a REST DELETE is a soft delete). */
  softDelete(tx: Tx, id: string): Promise<AdapterRecord | null>;
  /**
   * Writes stored column values back as the audit log recorded them (undo). Undo of a delete
   * restores `deleted_at` to NULL this way. Must refuse columns the model does not own.
   */
  restore(tx: Tx, id: string, columns: FieldValues): Promise<AdapterRecord | null>;
  /**
   * Undo of a create soft-deletes the record (no `cancelled` status): cancelling someone else's
   * creation then needs the delete level (changes/engine.ts, the database's soft-delete guard).
   */
  readonly cancelSoftDeletes?: boolean;
  /** Undo of a create: status `cancelled` where the model has one; default soft delete. */
  cancelCreate?(tx: Tx, id: string): Promise<AdapterRecord | null>;
  /**
   * False when a created record can be neither cancelled nor soft-deleted (e.g. a user's
   * profile): undo of its creation is refused at preview. Default: it can.
   */
  readonly cancelsCreate?: boolean;
  /**
   * Default "restore" (and cancel for a created record). `before` / `after` are the operation's
   * values of the changed columns. A model that answers for creations too (`context.action`
   * "insert") may compensate a creation instead of cancelling it (append-only stock moves).
   */
  undoStrategy?(
    record: AdapterRecord,
    before: FieldValues,
    after: FieldValues,
    context: UndoStrategyContext,
  ): UndoStrategy;
  /** See ModelDefinition `writeOrder`: the sort key of the records an undo creates. */
  writeOrder?(values: Readonly<Record<string, unknown>>): string;
  /**
   * Append-only (model `operations.update: false`): `update` and `restore` are refused; the
   * record service and change sets refuse updates and deletes before writing.
   */
  readonly appendOnly?: boolean;
  /**
   * False when the generic create is off (model `operations.create: false`): only an internal
   * insert (a module's service, a compensating undo) creates records.
   */
  readonly creatable?: boolean;
  /** An i18n key when the record may no longer change (issued invoice, 9.2); else null. */
  lockedReason?(record: AdapterRecord): string | null;
}

/** Adapters by subject. */
export interface AdapterSource {
  get(subject: string): ModelAdapter | undefined;
}

export function createAdapterRegistry(adapters: readonly ModelAdapter[]): AdapterSource {
  const bySubject = new Map<string, ModelAdapter>();
  for (const adapter of adapters) {
    if (!isSubject(adapter.subject) || bySubject.has(adapter.subject)) {
      throw new RecordError("adapter_invalid", { subject: adapter.subject });
    }
    bySubject.set(adapter.subject, adapter);
  }
  return { get: (subject) => bySubject.get(subject) };
}

/** The adapter of `subject`, or RecordError `unknown_subject`. */
export function requireAdapter(source: AdapterSource, subject: string): ModelAdapter {
  const adapter = source.get(subject);
  if (!adapter) throw new RecordError("unknown_subject", { subject });
  return adapter;
}

/** The adapter of `subject` for a generic write path: never an internal-only one. */
export function requirePublicAdapter(source: AdapterSource, subject: string): ModelAdapter {
  const adapter = requireAdapter(source, subject);
  if (adapter.internalOnly) throw new RecordError("unsupported", { subject });
  return adapter;
}

/** Validation contexts of the adapters of `subjects`, loaded once each in `tx`. */
export async function prepareAdapters(
  tx: Tx,
  source: AdapterSource,
  subjects: Iterable<string>,
): Promise<Map<string, ValidationContext>> {
  const contexts = new Map<string, ValidationContext>();
  for (const subject of new Set(subjects)) {
    const adapter = requireAdapter(source, subject);
    contexts.set(subject, adapter.prepare ? await adapter.prepare(tx) : {});
  }
  return contexts;
}
