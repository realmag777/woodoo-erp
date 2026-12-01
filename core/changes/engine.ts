// The change-set engine (DIRECTRICES 6.3, 6.4, 13): preview → confirmation token + exact count
// → apply in batches → undo. One engine for the bulk editor, MCP and REST (10.9).
//
// - preview: validates and plans every change (reads current values, excludes invalid, locked,
//   deleted, unchanged), asks modules for side effects, stores the plan with the sha256 of a
//   one-time token, and returns the token with the exact count. Writes nothing else.
// - apply: the token must exist for this user and key, be unused and unexpired, and come with
//   the exact count; the plan is re-checked (same applicable records, current before-values),
//   the token is consumed and an operation opened; then batches of 200 run, each in its own
//   transaction under that operation; a failed batch stops the run (status `partial`).
// - previewUndo: the inverse of an operation from its audit entries, previewed like any change;
//   applied with the same `apply`.
import "server-only";

import { z } from "zod";

import { isDbError, withActor, type Actor, type Tx } from "../db";
import type { HookDispatcher, PreviewSideEffect } from "../hooks";
import { logger } from "../logger";
import { can, canInTransaction, requirePermission } from "../permissions/can";
import { PermissionError } from "../permissions/errors";
import type { RequiredLevel } from "../permissions/types";
import { requireAdapter, requirePublicAdapter, type AdapterSource } from "../records/adapter";
import { createWriteContext, emitRecordSaved } from "../records/context";
import { constraintMessageKey, translateWriteError } from "../records/db-errors";
import { RecordError } from "../records/errors";
import {
  beginOperation,
  finishOperation,
  isOperationKind,
  markUndone,
  readOperation,
  resumeOperation,
  type OperationReport,
  type OperationRow,
  type OperationSummary,
} from "../records/operations";

import { ChangeError, batchFailedKey, changedSincePreviewKey, undoRefusalKeys } from "./errors";
import { planRequests, requestOf, type Plan, type PlanRequest } from "./plan";
import { changeSetSchema, issuePaths, plannedChangeSetSchema } from "./schema";
import { changeSetHash, confirmationHash, newConfirmation } from "./token";
import type {
  ApplyResult,
  ChangeSetInput,
  ExcludedItem,
  FailedItem,
  PlannedChangeSet,
  PlannedItem,
  PreviewResult,
  UndoPreviewResult,
} from "./types";
import {
  buildUndoPlan,
  checkUndoable,
  findOverwrites,
  readAuditEntries,
  type AuditEntry,
} from "./undo";
import { writeItem, type Written } from "./write";

/** Records per batch transaction (DIRECTRICES 13.3). */
export const BATCH_SIZE = 200;

export interface ChangeEngineDeps {
  readonly adapters: AdapterSource;
  readonly hooks: HookDispatcher;
  /** Default BATCH_SIZE; smaller only in tests. */
  readonly batchSize?: number;
}

/**
 * A change set built by a core service (custom fields) or a module's own MCP tool, with requests
 * it planned itself — creates may carry chosen ids, so its items can point at each other.
 */
export interface ServicePlanInput {
  /** A registered kind other than `undo`. */
  readonly kind: string;
  readonly subject: string;
  readonly summary: OperationSummary;
  readonly requests: readonly PlanRequest[];
  /** See `ChangeSetInput.unchangedOnly`. */
  readonly unchangedOnly?: boolean;
}

export interface ChangeEngine {
  preview(actor: Actor, changeSet: ChangeSetInput): Promise<PreviewResult>;
  /**
   * Preview of a change set a core service or a module's own action built (it may hold
   * `unset_custom`, target internal-only adapters and create records with chosen ids). Same
   * rights, plan, token and count as `preview`; its requests are built by that code, never taken
   * from MCP or REST input as they are.
   */
  previewPlan(actor: Actor, input: ServicePlanInput): Promise<PreviewResult>;
  previewUndo(actor: Actor, operationId: string): Promise<UndoPreviewResult>;
  /**
   * Whether the actor may undo the operation (the rights previewUndo checks first: undo or their
   * own operation, write on every subject it touched), without building a preview: a page offers
   * "Undo" only then (user testing, the sales role after confirming an order).
   */
  mayUndo(actor: Actor, operationId: string): Promise<boolean>;
  apply(actor: Actor, token: string, confirmedCount: number): Promise<ApplyResult>;
}

const uuid = z.uuid();

/** The level each planned write needs: undo writes back (write), delete needs delete. */
function requiredLevels(kind: string, items: readonly { op: string; subject: string }[]) {
  const levels = new Map<string, RequiredLevel>();
  for (const item of items) {
    const level: RequiredLevel = kind !== "undo" && item.op === "delete" ? "delete" : "write";
    if (levels.get(item.subject) !== "delete") levels.set(item.subject, level);
  }
  return levels;
}

/**
 * Generic kinds — what forms, bulk, MCP and REST write — never touch `serviceOnly` fields; a
 * module's own kind (`sales_confirm`) and an undo do.
 */
function isInternalKind(kind: string): boolean {
  return kind !== "save" && kind !== "bulk";
}

/** Capabilities that come with an operation kind, whatever the number of records. */
const kindCapabilities: Readonly<Record<string, string>> = {
  undo: "undo",
  custom_field: "custom_fields",
};

/**
 * Capability a change set needs besides model rights: the kind's own (`undo`, `custom_fields`),
 * or `bulk` for more than one record of a generic kind. A module's own kind (a quotation with
 * its lines, a confirmation and its reservation moves) is one document, not a bulk change: it
 * needs only the model rights, and so does its undo.
 */
function requiredCapability(kind: string, count: number): string | null {
  const own = kindCapabilities[kind];
  if (own) return own;
  return !isInternalKind(kind) && count > 1 ? "bulk" : null;
}

async function checkRightsInTransaction(
  tx: Tx,
  kind: string,
  items: readonly { op: string; subject: string }[],
): Promise<void> {
  const capability = requiredCapability(kind, items.length);
  if (capability && !(await canInTransaction(tx, capability, "write"))) {
    throw new PermissionError("forbidden", { subject: capability, level: "write" });
  }
  for (const [subject, level] of requiredLevels(kind, items)) {
    if (!(await canInTransaction(tx, subject, level))) {
      throw new PermissionError("forbidden", { subject, level });
    }
  }
}

/**
 * An undo needs what the operation it undoes needed (besides `undo` and write on every subject):
 * the kind's capability (`custom_fields`, or `bulk` for more than one record) and `delete` on
 * every subject where it set or cleared `deleted_at` (a soft delete, or a custom field's hard
 * delete, which app.can gives only to the admin in person). Checked at preview and again at
 * apply, so a key or a role that could not have done the change cannot undo it either.
 */
export async function checkUndoRights(
  tx: Tx,
  operation: Pick<OperationRow, "kind" | "recordCount">,
  entries: readonly AuditEntry[],
): Promise<void> {
  const capability =
    operation.kind === "undo" ? null : requiredCapability(operation.kind, operation.recordCount);
  if (capability && !(await canInTransaction(tx, capability, "write"))) {
    throw new PermissionError("forbidden", { subject: capability, level: "write" });
  }
  const deleting = new Set(
    entries
      .filter((entry) => entry.changedFields.includes("deleted_at"))
      .map((entry) => entry.subject),
  );
  for (const subject of deleting) {
    if (!(await canInTransaction(tx, subject, "delete"))) {
      throw new PermissionError("forbidden", { subject, level: "delete" });
    }
  }
}

/**
 * An undo of a person's own profile change (kind `profile_self`) by that person: it needs what
 * the change needed — being that person — and neither `undo` nor write on the model. Its items
 * may only restore their own record (the database checks the same, operation_begin and
 * app.audit_row).
 */
function isSelfUndo(
  actor: Actor,
  operation: Pick<OperationRow, "kind" | "userId" | "keyId">,
): boolean {
  return (
    actor.kind === "human" &&
    operation.kind === "profile_self" &&
    operation.userId === actor.userId &&
    operation.keyId === null
  );
}

/** Did this actor run the operation — the same person and the same key (or both without)? */
function isOwnOperation(actor: Actor, operation: Pick<OperationRow, "userId" | "keyId">): boolean {
  return (
    operation.userId === actor.userId &&
    operation.keyId === (actor.kind === "human" ? null : actor.keyId)
  );
}

/**
 * Undo of a create soft-deletes the record (DIRECTRICES 3.6). Without the delete level, only the
 * creator may take a creation back: cancelling someone else's needs `delete` on the model — the
 * rule the database's soft-delete guard keeps (app.undo_cancels_created) — refused here, at the
 * preview, with its reason instead of a failed apply. Models that cancel another way (a
 * `cancelled` status) and internal adapters keep their own rules.
 */
async function checkCancelRights(
  tx: Tx,
  adapters: AdapterSource,
  actor: Actor,
  operation: Pick<OperationRow, "userId" | "keyId">,
  requests: readonly PlanRequest[],
): Promise<void> {
  if (isOwnOperation(actor, operation)) return;
  const softDeleting = new Set(
    requests
      .filter((request) => request.op === "cancel_create")
      .map((request) => request.subject)
      .filter((subject) => {
        const adapter = adapters.get(subject);
        return adapter?.cancelSoftDeletes === true && !adapter.internalOnly;
      }),
  );
  for (const subject of softDeleting) {
    if (!(await canInTransaction(tx, subject, "delete"))) {
      throw new ChangeError("undo_refused", { reason: undoRefusalKeys.othersCreation, subject });
    }
  }
}

function checkSelfItems(
  actor: Actor,
  subject: string,
  items: readonly { op: string; subject: string; id?: string }[],
): void {
  const own = items.every(
    (item) => item.op === "restore" && item.subject === subject && item.id === actor.userId,
  );
  if (!own) throw new PermissionError("forbidden", { subject, level: "write" });
}

function excludedIds(excluded: readonly ExcludedItem[]): string[] {
  return excluded.map((item) => item.id ?? `#${item.index}`).slice(0, 50);
}

export function createChangeEngine({
  adapters,
  hooks,
  batchSize = BATCH_SIZE,
}: ChangeEngineDeps): ChangeEngine {
  async function storePreview(
    tx: Tx,
    actor: Actor,
    planned: PlannedChangeSet,
    plan: Plan,
  ): Promise<PreviewResult> {
    const context = { tx, actor };
    const sideEffects: readonly PreviewSideEffect[] = await hooks.applyFilters(
      "changes.preview.side_effects",
      [],
      {
        kind: planned.kind,
        subject: planned.subject,
        items: planned.items.map((item) => ({
          subject: item.subject,
          op: item.op,
          id: item.op === "create" ? null : item.id,
          values: item.op === "update" ? item.patch : "values" in item ? item.values : {},
        })),
      },
      context,
    );
    const items = plan.planned.map((entry) => entry.preview);
    if (planned.items.length === 0) {
      return {
        previewId: null,
        token: null,
        count: 0,
        items,
        excluded: plan.excluded,
        sideEffects,
        expiresAt: null,
      };
    }
    // Housekeeping: the actor's own previews that expired more than a day ago.
    await tx`delete from app.core_previews where expires_at < now() - interval '1 day'`;
    const confirmation = newConfirmation();
    const [row] = await tx<{ id: string; expires_at: Date }[]>`
      insert into app.core_previews
        (token_hash, operation_kind, subject, change_set, change_set_hash, record_count)
      values (
        ${confirmation.hash}, ${planned.kind}, ${planned.subject},
        ${tx.json(JSON.parse(JSON.stringify(planned)))}, ${changeSetHash(planned)},
        ${planned.items.length}
      )
      returning id, expires_at
    `;
    const stored = row as { id: string; expires_at: Date };
    return {
      previewId: stored.id,
      token: confirmation.plaintext,
      count: planned.items.length,
      items,
      excluded: plan.excluded,
      sideEffects,
      expiresAt: stored.expires_at,
    };
  }

  async function run<T>(actor: Actor, subject: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await withActor(actor, fn);
    } catch (error) {
      throw translateWriteError(error, subject);
    }
  }

  interface Claim {
    readonly planned: PlannedChangeSet;
    readonly operationId: string | null;
    /** Ids (or `#index`) of the records that make the claim stale. */
    readonly stale: readonly string[];
    readonly changedSincePreview: readonly string[];
  }

  /** Phase 1 of apply: check token, count and rights, re-plan, consume, open the operation. */
  async function claim(tx: Tx, actor: Actor, hash: Buffer, confirmedCount: number): Promise<Claim> {
    const [preview] = await tx<
      {
        id: string;
        change_set: unknown;
        change_set_hash: Uint8Array;
        record_count: number;
        expired: boolean;
        used_at: Date | null;
      }[]
    >`
      select id, change_set, change_set_hash, record_count, expires_at <= now() as expired, used_at
      from app.core_previews
      where token_hash = ${hash}
      for update
    `;
    if (!preview) throw new ChangeError("confirmation_invalid");
    if (preview.used_at) throw new ChangeError("confirmation_used");
    if (preview.expired) throw new ChangeError("confirmation_expired");
    if (preview.record_count !== confirmedCount) {
      throw new ChangeError("count_mismatch", { confirmed: confirmedCount });
    }
    const parsed = plannedChangeSetSchema.safeParse(preview.change_set);
    if (
      !parsed.success ||
      !changeSetHash(preview.change_set).equals(Buffer.from(preview.change_set_hash))
    ) {
      throw new ChangeError("confirmation_invalid");
    }
    const planned = parsed.data as PlannedChangeSet;
    if (planned.items.length !== preview.record_count)
      throw new ChangeError("confirmation_invalid");
    const origin = planned.undoOf ? await readOperation(tx, planned.undoOf) : null;
    if (planned.undoOf && !origin) throw new ChangeError("operation_not_found");
    if (origin && isSelfUndo(actor, origin)) {
      checkSelfItems(actor, planned.subject, planned.items);
    } else {
      await checkRightsInTransaction(tx, planned.kind, planned.items);
    }
    if (planned.undoOf && origin) {
      await checkUndoRights(tx, origin, await readAuditEntries(tx, planned.undoOf));
    }

    const recheck = await planRequests(tx, adapters, planned.items.map(requestOf), {
      lock: false,
      strict: false,
      internal: isInternalKind(planned.kind),
    });
    await tx`update app.core_previews set used_at = now() where id = ${preview.id}`;
    if (recheck.excluded.length > 0) {
      // The token is spent: the data changed, the caller must preview again.
      return {
        planned,
        operationId: null,
        stale: excludedIds(recheck.excluded),
        changedSincePreview: [],
      };
    }
    const changedSincePreview = recheck.planned
      .filter((entry) => entry.preview.changedSinceLoaded && entry.preview.id)
      .map((entry) => entry.preview.id as string);
    // A change computed from the preview's values is not applied over a write made since.
    if (planned.unchangedOnly && changedSincePreview.length > 0) {
      return {
        planned,
        operationId: null,
        stale: changedSincePreview.slice(0, 50),
        changedSincePreview,
      };
    }
    const operationId = await beginOperation(tx, {
      kind: planned.kind,
      subject: planned.subject,
      summary: planned.summary,
      ...(planned.undoOf
        ? {
            undoOf: planned.undoOf,
            // Records an undo creates come only from compensating change sets.
            compensationSubjects: [
              ...new Set(
                planned.items.filter((item) => item.op === "create").map((item) => item.subject),
              ),
            ],
          }
        : {}),
    });
    return { planned, operationId, stale: [], changedSincePreview };
  }

  /**
   * Phase 3: closes the operation — always. The database decides the final status from what was
   * written; an applied undo marks its operation undone in the same transaction. If that fails,
   * the operation is still closed (as partial, which leaves the undo retryable) before the error
   * goes up, so nothing stays `applying`.
   */
  async function close(
    actor: Actor,
    operationId: string,
    planned: PlannedChangeSet,
    requested: "applied" | "partial" | "failed",
    report: OperationReport | null,
  ): Promise<"applied" | "partial" | "failed"> {
    try {
      return await withActor(actor, async (tx) => {
        await resumeOperation(tx, operationId);
        const status = await finishOperation(tx, operationId, requested, report);
        if (planned.undoOf && status === "applied") await markUndone(tx, planned.undoOf);
        return status;
      });
    } catch (error) {
      logger.error("closing an operation failed", {
        operationId,
        code: isDbError(error) ? error.code : "error",
      });
      await withActor(actor, async (tx) => {
        await resumeOperation(tx, operationId);
        await finishOperation(
          tx,
          operationId,
          requested === "failed" ? "failed" : "partial",
          report,
        );
      });
      throw translateWriteError(error, planned.subject);
    }
  }

  class BatchRefused extends Error {
    constructor(readonly failed: readonly FailedItem[]) {
      super("batch refused");
    }
  }

  /** Phase 2: one batch in its own transaction under the operation. */
  async function applyBatch(
    actor: Actor,
    operationId: string,
    items: readonly PlannedItem[],
    offset: number,
    undo: boolean,
    unchangedOnly: boolean,
    internal: boolean,
  ): Promise<Written[]> {
    return withActor(actor, async (tx) => {
      await resumeOperation(tx, operationId);
      const plan = await planRequests(tx, adapters, items.map(requestOf), {
        lock: true,
        strict: false,
        internal,
      });
      if (plan.excluded.length > 0) {
        throw new BatchRefused(
          plan.excluded.map((item) => ({
            index: offset + item.index,
            id: item.id,
            reason: item.messageKey,
          })),
        );
      }
      // Written by another apply between this one's claim and its batch (rows now locked).
      const changed = unchangedOnly
        ? plan.planned.filter((entry) => entry.preview.changedSinceLoaded)
        : [];
      if (changed.length > 0) {
        throw new BatchRefused(
          changed.map((entry) => ({
            index: offset + entry.index,
            id: entry.preview.id,
            reason: changedSincePreviewKey,
          })),
        );
      }
      const context = createWriteContext({ adapters, hooks }, tx, actor, operationId);
      const written: Written[] = [];
      for (const entry of plan.planned) {
        const result = await writeItem(tx, adapters, entry.item, { undo });
        if (!result) {
          throw new BatchRefused([
            {
              index: offset + entry.index,
              id: entry.preview.id,
              reason: "changes.excluded.notFound",
            },
          ]);
        }
        await emitRecordSaved(hooks, context, result.subject, result.id, result.action);
        written.push(result);
      }
      return written;
    });
  }

  /** Rights, plan (strict) and stored preview of a change set; shared by both previews. */
  async function planAndStore(
    actor: Actor,
    kind: string,
    subject: string,
    summaryOf: ((count: number) => OperationSummary) | OperationSummary,
    requests: readonly PlanRequest[],
    unchangedOnly = false,
  ): Promise<PreviewResult> {
    const capability = requiredCapability(kind, requests.length);
    if (capability) await requirePermission(actor, capability, "write");
    for (const [target, level] of requiredLevels(kind, requests)) {
      await requirePermission(actor, target, level);
    }

    return run(actor, subject, async (tx) => {
      // Only registered kinds: history labels cannot be invented through MCP or REST.
      if (!(await isOperationKind(tx, kind))) {
        throw new ChangeError("invalid_change_set", { issues: ["kind"] });
      }
      const plan = await planRequests(tx, adapters, requests, {
        lock: false,
        strict: true,
        internal: isInternalKind(kind),
      });
      const planned: PlannedChangeSet = {
        kind,
        subject,
        summary: typeof summaryOf === "function" ? summaryOf(plan.planned.length) : summaryOf,
        ...(unchangedOnly ? { unchangedOnly: true as const } : {}),
        items: plan.planned.map((entry) => entry.item),
      };
      return storePreview(tx, actor, planned, plan);
    });
  }

  return {
    async preview(actor, input) {
      const parsed = changeSetSchema.safeParse(input);
      if (!parsed.success) {
        throw new ChangeError("invalid_change_set", { issues: issuePaths(parsed.error) });
      }
      const changeSet = parsed.data;
      const requests: PlanRequest[] = changeSet.items.map(
        (item) => ({ ...item, subject: item.subject ?? changeSet.subject }) as PlanRequest,
      );
      // Internal-only models (custom field definitions) change only through their service.
      requirePublicAdapter(adapters, changeSet.subject);
      requests.forEach((request) => {
        const adapter = requirePublicAdapter(adapters, request.subject);
        // Append-only models (stock moves) take no update or delete; models whose create is
        // off create records only through their module's service.
        const refused =
          request.op === "create" ? adapter.creatable === false : adapter.appendOnly === true;
        if (refused) throw new RecordError("unsupported", { subject: request.subject });
      });
      const kind = changeSet.kind ?? (requests.length > 1 ? "bulk" : "save");
      return planAndStore(
        actor,
        kind,
        changeSet.subject,
        changeSet.summary ??
          ((count) => ({
            key: kind === "save" ? "operations.summary.saved" : "operations.summary.changeSet",
            params: { subject: changeSet.subject, count },
          })),
        requests,
        changeSet.unchangedOnly === true,
      );
    },

    async previewPlan(actor, input) {
      if (input.kind === "undo" || input.requests.length === 0) {
        throw new ChangeError("invalid_change_set", { issues: ["kind"] });
      }
      requireAdapter(adapters, input.subject);
      input.requests.forEach((request) => requireAdapter(adapters, request.subject));
      return planAndStore(
        actor,
        input.kind,
        input.subject,
        input.summary,
        input.requests,
        input.unchangedOnly === true,
      );
    },

    async previewUndo(actor, operationId) {
      if (!uuid.safeParse(operationId).success) throw new ChangeError("operation_not_found");
      const mayUndo = await can(actor, "undo", "write");

      return run(actor, "undo", async (tx) => {
        const operation = await readOperation(tx, operationId);
        const self = operation !== null && isSelfUndo(actor, operation);
        if (!mayUndo && !self)
          throw new PermissionError("forbidden", { subject: "undo", level: "write" });
        if (!operation) throw new ChangeError("operation_not_found");
        checkUndoable(operation);
        // Rights on every subject the operation touched, before reading its entries under RLS.
        const subjects = await tx<{ subject: string; entries: string }[]>`
          select subject, entries from app.operation_audit_subjects(${operationId})
        `;
        for (const { subject } of subjects) {
          if (!self && !(await canInTransaction(tx, subject, "write"))) {
            throw new PermissionError("forbidden", { subject, level: "write" });
          }
        }
        const entries = await readAuditEntries(tx, operationId);
        const total = subjects.reduce((sum, row) => sum + Number(row.entries), 0);
        if (entries.length !== total)
          throw new PermissionError("forbidden", { subject: operation.subject });

        await checkUndoRights(tx, operation, entries);
        const undo = await buildUndoPlan(tx, adapters, entries, operation);
        if (self) checkSelfItems(actor, operation.subject, undo.requests);
        await checkCancelRights(tx, adapters, actor, operation, undo.requests);
        for (const [subject] of requiredLevels("undo", undo.requests)) {
          if (!self && !(await canInTransaction(tx, subject, "write"))) {
            throw new PermissionError("forbidden", { subject, level: "write" });
          }
        }
        const plan = await planRequests(tx, adapters, undo.requests, {
          lock: false,
          strict: true,
          internal: true,
        });
        const planned: PlannedChangeSet = {
          kind: "undo",
          subject: operation.subject,
          summary: {
            key: "operations.summary.undo",
            params: { subject: operation.subject, count: plan.planned.length },
          },
          undoOf: operation.id,
          items: plan.planned.map((entry) => entry.item),
        };
        const preview = await storePreview(tx, actor, planned, plan);
        const overwrites = await findOverwrites(tx, operationId, entries, undo);
        return { ...preview, operationId, overwrites };
      });
    },

    async mayUndo(actor, operationId) {
      if (!uuid.safeParse(operationId).success) return false;
      const mayUndo = await can(actor, "undo", "write");
      try {
        return await withActor(actor, async (tx) => {
          const operation = await readOperation(tx, operationId);
          if (!operation) return false;
          const self = isSelfUndo(actor, operation);
          if (!mayUndo && !self) return false;
          checkUndoable(operation);
          if (self) return true;
          const subjects = await tx<{ subject: string }[]>`
            select subject from app.operation_audit_subjects(${operationId})
          `;
          for (const { subject } of subjects) {
            if (!(await canInTransaction(tx, subject, "write"))) return false;
          }
          return true;
        });
      } catch {
        return false;
      }
    },

    async apply(actor, token, confirmedCount) {
      const hash = confirmationHash(token);
      if (!hash) throw new ChangeError("confirmation_invalid");
      if (!Number.isSafeInteger(confirmedCount) || confirmedCount < 1) {
        throw new ChangeError("count_mismatch", { confirmed: String(confirmedCount) });
      }

      let claimed: Claim;
      try {
        claimed = await withActor(actor, (tx) => claim(tx, actor, hash, confirmedCount));
      } catch (error) {
        // operation_begin refuses an undo of an operation undone (or being undone) meanwhile.
        if (isDbError(error) && (error.code === "55000" || error.code === "23505")) {
          throw new ChangeError("already_undone", {}, { cause: error });
        }
        throw translateWriteError(error, "changes");
      }
      if (!claimed.operationId) {
        throw new ChangeError("stale", { records: [...claimed.stale] });
      }
      const { planned, operationId } = claimed;

      const written: Written[] = [];
      const failed: FailedItem[] = [];
      let notAttempted = 0;
      let batches = 0;
      for (let offset = 0; offset < planned.items.length; offset += batchSize) {
        const batch = planned.items.slice(offset, offset + batchSize);
        batches++;
        try {
          written.push(
            ...(await applyBatch(
              actor,
              operationId,
              batch,
              offset,
              planned.undoOf !== undefined,
              planned.unchangedOnly === true,
              isInternalKind(planned.kind),
            )),
          );
        } catch (error) {
          // A database refusal as the typed error it means (a named guard, a missing link).
          const refusal =
            error instanceof BatchRefused ? error : translateWriteError(error, planned.subject);
          const reasons =
            refusal instanceof BatchRefused
              ? refusal.failed
              : batch.map((item, index) => ({
                  index: offset + index,
                  id: item.op === "create" ? null : item.id,
                  // The refusal's own message when it has one (a guard named by its constraint,
                  // a field issue, a permission), so the caller can say why.
                  reason:
                    refusal instanceof RecordError
                      ? (refusal.issues[0]?.messageKey ?? refusal.messageKey)
                      : refusal instanceof PermissionError
                        ? refusal.messageKey
                        : (constraintMessageKey(refusal) ?? batchFailedKey),
                }));
          // The whole batch rolled back: every item in it failed.
          const listed = new Set(reasons.map((reason) => reason.index));
          failed.push(
            ...reasons,
            ...batch
              .map((item, index) => ({ item, index: offset + index }))
              .filter(({ index }) => !listed.has(index))
              .map(({ item, index }) => ({
                index,
                id: item.op === "create" ? null : item.id,
                reason: batchFailedKey,
              })),
          );
          notAttempted = planned.items.length - offset - batch.length;
          logger.warn("change set batch failed", {
            operationId,
            batch: batches,
            code: isDbError(error)
              ? error.code
              : error instanceof BatchRefused
                ? "refused"
                : "error",
            // The guard or constraint that refused it (a name, never a value).
            ...(isDbError(error) && error.constraint_name
              ? { constraint: error.constraint_name }
              : {}),
          });
          break;
        }
      }

      const applied = written.length;
      const requested = failed.length === 0 ? "applied" : applied > 0 ? "partial" : "failed";
      const report: OperationReport | null =
        failed.length === 0 ? null : { failed: failed.slice(0, 500), notAttempted };
      const status = await close(actor, operationId, planned, requested, report);
      // An undo whose restores all found the before-values already in place restored nothing:
      // the database closed it as failed. Say so, typed (6.3), instead of reporting a success.
      if (planned.undoOf && status === "failed" && requested !== "failed") {
        throw new ChangeError("stale", { reason: undoRefusalKeys.nothingLeft });
      }

      return {
        operationId,
        status,
        applied,
        batches,
        failed,
        notAttempted,
        changedSincePreview: claimed.changedSincePreview,
        ...(planned.undoOf ? { undoOf: planned.undoOf } : {}),
        written,
      };
    },
  };
}
