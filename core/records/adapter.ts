// The model adapter port (DIRECTRICES 1.6, 1.9): what the record service and the change-set
// engine need from a model. The model engine (2.4) generates one adapter per model definition;
// tests use hand-written fixture adapters. Every method runs inside the caller's transaction,
// which runs as the actor under Row Level Security, so an adapter never decides permissions.
import type { ChangeSetInput } from "../changes/types";
import type { Tx } from "../db";
import type { ErrorParams } from "../errors";
import { isSubject } from "../models/subject";

import { RecordError } from "./errors";

/**
 * Stored values keyed by column name (custom fields live inside the `custom` column). The
 * audit log stores rows the same way, so undo writes back exactly what it read.
 */
export type FieldValues = Readonly<Record<string, unknown>>;

/** One record as an adapter reads it. Soft-deleted records are returned with `deleted`. */
export interface AdapterRecord {
  readonly id: string;
  readonly values: FieldValues;
  readonly deleted: boolean;
  /** Short display name for previews and warnings (e.g. the record's title field). */
  readonly title?: string;
}

export type ValidationMode = "create" | "update";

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

export interface ModelAdapter {
  /** Permission and audit subject of the model: `<module>.<model>` (core/models/subject). */
  readonly subject: string;
  /**
   * Validates user input with the model's Zod schema. "create" checks required fields;
   * "update" checks a partial patch (with the current record for cross-field rules).
   * Returns only known fields, normalised.
   */
  validate(input: unknown, mode: ValidationMode, current?: AdapterRecord): ValidationResult;
  /** The records with these ids the actor can see; `lock` takes row locks (FOR UPDATE). */
  read(
    tx: Tx,
    ids: readonly string[],
    options?: { readonly lock?: boolean },
  ): Promise<readonly AdapterRecord[]>;
  insert(tx: Tx, values: FieldValues): Promise<AdapterRecord>;
  /** Null when the row is not visible or not writable for the actor. */
  update(tx: Tx, id: string, patch: FieldValues): Promise<AdapterRecord | null>;
  /** Sets `deleted_at` (models soft-delete; a REST DELETE is a soft delete). */
  softDelete(tx: Tx, id: string): Promise<AdapterRecord | null>;
  /**
   * Writes stored column values back as the audit log recorded them (undo). Undo of a delete
   * restores `deleted_at` to NULL this way. Must refuse columns the model does not own.
   */
  restore(tx: Tx, id: string, columns: FieldValues): Promise<AdapterRecord | null>;
  /** Undo of a create: status `cancelled` where the model has one; default soft delete. */
  cancelCreate?(tx: Tx, id: string): Promise<AdapterRecord | null>;
  /** Default "restore". `before` / `after` are the operation's values of the changed columns. */
  undoStrategy?(record: AdapterRecord, before: FieldValues, after: FieldValues): UndoStrategy;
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
