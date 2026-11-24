// The custom field service (DIRECTRICES 11, 3.6, 13): every change to a definition — create,
// edit, reorder, archive, restore, hard delete — is a change set of kind `custom_field` on
// `core.custom_field`, previewed with a confirmation token and the exact count, applied as one
// audited operation and undone from the audit log. The Settings page uses it now; the MCP tools
// `custom_fields_*` (stage 7) and REST (stage 8) will call the same functions.
//
// Rights: the `custom_fields` capability plus write on the model (a field never lets anyone
// reach values the model itself would refuse); a hard delete also needs `delete` on
// `core.custom_field`, which app.can gives only to a person with the admin role.
import "server-only";

import { z } from "zod";

import type { ApplyResult, ChangeEngine, PlanRequest, PreviewResult } from "../changes";
import { MAX_CHANGE_ITEMS } from "../changes";
import { withActor, type Actor, type Tx } from "../db";
import { ident, sql } from "../fields/sql";
import { runQuery } from "../models/query";
import { idColumnOf, type ModelRegistry } from "../models/registry";
import type { ModelDefinition } from "../models/types";
import { can, requirePermission } from "../permissions/can";
import type { AdapterSource, FieldIssue } from "../records/adapter";
import type { OperationSummary } from "../records/operations";

import { readDefinitions } from "./adapter";
import { toDefinition } from "./definition";
import { CustomFieldError } from "./errors";
import {
  CUSTOM_FIELD_KIND,
  CUSTOM_FIELD_SUBJECT,
  CUSTOM_FIELDS_CAPABILITY,
  MAX_CUSTOM_FIELDS,
  type CustomFieldDefinition,
  type CustomFieldOption,
  type CustomFieldType,
  type LocalizedText,
} from "./types";

/** A new field (camelCase API; stored columns are snake_case). */
export interface CustomFieldInput {
  readonly subject: string;
  readonly key: string;
  readonly type: CustomFieldType;
  readonly labels: LocalizedText;
  readonly help?: LocalizedText;
  readonly required?: boolean;
  readonly defaultValue?: unknown;
  readonly options?: readonly CustomFieldOption[];
  readonly showInList?: boolean;
  readonly searchable?: boolean;
}

export type CustomFieldPatch = Partial<Omit<CustomFieldInput, "subject" | "key">>;

export interface CustomFieldPreview extends PreviewResult {
  /** The model the field belongs to. */
  readonly model: string;
  /** Records holding a value that a hard delete removes it from (0 otherwise). */
  readonly valueCount: number;
}

export interface ManagedModel {
  readonly subject: string;
  readonly label: ModelDefinition["label"];
}

export interface CustomFieldService {
  /** Models whose fields the actor may manage: `custom_fields` and write on the model. */
  managedModels(actor: Actor): Promise<ManagedModel[]>;
  /** Active and archived definitions of a model (not hard-deleted), in configured order. */
  list(actor: Actor, subject: string): Promise<CustomFieldDefinition[]>;
  get(actor: Actor, id: string): Promise<CustomFieldDefinition>;
  /** Records of the model holding a value for the field (optionally this value). */
  valueCount(actor: Actor, subject: string, key: string, value?: unknown): Promise<number>;
  previewCreate(actor: Actor, input: unknown): Promise<CustomFieldPreview>;
  previewUpdate(actor: Actor, id: string, patch: unknown): Promise<CustomFieldPreview>;
  previewArchive(actor: Actor, id: string): Promise<CustomFieldPreview>;
  previewRestore(actor: Actor, id: string): Promise<CustomFieldPreview>;
  previewMove(actor: Actor, id: string, direction: "up" | "down"): Promise<CustomFieldPreview>;
  /** Hard delete of an archived field and its values (admin, in person). */
  previewDelete(actor: Actor, id: string): Promise<CustomFieldPreview>;
  /** Applies a preview of this service (token + exact count) and refreshes the schemas. */
  apply(actor: Actor, token: string, count: number): Promise<ApplyResult>;
}

export interface CustomFieldServiceDeps {
  readonly models: ModelRegistry;
  readonly adapters: AdapterSource;
  readonly changes: ChangeEngine;
}

const localized = z.record(z.string().max(5), z.string().max(1000));
const option = z.strictObject({ value: z.string().max(80), labels: localized });
const patchShape = {
  type: z.string().max(20),
  labels: localized,
  help: localized,
  required: z.boolean(),
  defaultValue: z.unknown(),
  options: z.array(option).max(100),
  showInList: z.boolean(),
  searchable: z.boolean(),
};
const inputSchema = z.strictObject({
  subject: z.string().max(64),
  key: z.string().max(80),
  ...patchShape,
  help: patchShape.help.optional(),
  required: patchShape.required.optional(),
  defaultValue: patchShape.defaultValue.optional(),
  options: patchShape.options.optional(),
  showInList: patchShape.showInList.optional(),
  searchable: patchShape.searchable.optional(),
});
const patchSchema = z.strictObject(patchShape).partial();
const uuid = z.uuid();

/** The stored column of each API name. */
const columnOf: Readonly<Record<string, string>> = {
  type: "type",
  labels: "labels",
  help: "help",
  required: "required",
  defaultValue: "default_value",
  options: "options",
  showInList: "show_in_list",
  searchable: "searchable",
};

/** API names back from stored columns, for issues the form shows under its inputs. */
const apiNameOf: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(columnOf).map(([api, column]) => [column, api]),
);

function toColumns(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(input)
      .filter(([name, value]) => value !== undefined && name in columnOf)
      .map(([name, value]) => [columnOf[name] as string, value]),
  );
}

/** An issue path of the stored form (`default_value`, `options.0.value`) in API names. */
function apiIssue(issue: FieldIssue): FieldIssue {
  const [head = "", ...rest] = issue.field.split(".");
  return { ...issue, field: [apiNameOf[head] ?? head, ...rest].join(".") };
}

function shapeError(error: z.ZodError): CustomFieldError {
  return new CustomFieldError(
    "invalid",
    {},
    {
      issues: [...new Set(error.issues.map((problem) => problem.path.join(".") || "values"))].map(
        (field) => ({ field, messageKey: "validation.invalid" }),
      ),
    },
  );
}

const now = () => new Date().toISOString();

export function createCustomFieldService(deps: CustomFieldServiceDeps): CustomFieldService {
  const { models, adapters, changes } = deps;

  /** A model that can hold custom fields: registered, enabled, not the definitions themselves. */
  function modelOf(subject: string): ModelDefinition {
    const definition = models.get(subject);
    if (!definition || subject === CUSTOM_FIELD_SUBJECT || !adapters.get(subject)) {
      throw new CustomFieldError("not_a_model", { subject });
    }
    return definition;
  }

  async function requireManage(actor: Actor, subject: string): Promise<ModelDefinition> {
    const definition = modelOf(subject);
    await requirePermission(actor, CUSTOM_FIELDS_CAPABILITY, "write");
    await requirePermission(actor, subject, "write");
    return definition;
  }

  async function load(actor: Actor, id: string): Promise<CustomFieldDefinition> {
    if (!uuid.safeParse(id).success) throw new CustomFieldError("not_found");
    const [row] = await withActor(actor, (tx) => readDefinitions(tx, { ids: [id] }));
    // Not visible (no read on the model) and hard-deleted look the same.
    if (!row || row.deleted_at !== null) throw new CustomFieldError("not_found");
    return toDefinition(row.id, row);
  }

  async function countIn(tx: Tx, subject: string, key: string, value?: unknown) {
    const [row] = await tx<{ count: string }[]>`
      select app.custom_field_value_count(
        ${subject}, ${key}, ${value === undefined ? null : JSON.stringify(value)}::text::jsonb
      )::text as count
    `;
    return Number(row?.count ?? 0);
  }

  async function preview(
    actor: Actor,
    model: string,
    summary: OperationSummary,
    requests: readonly PlanRequest[],
  ): Promise<CustomFieldPreview> {
    const result = await changes.previewPlan(actor, {
      kind: CUSTOM_FIELD_KIND,
      subject: CUSTOM_FIELD_SUBJECT,
      summary,
      requests,
    });
    // A definition the engine found invalid: its problems go back to the caller's form.
    const invalid = result.excluded.find(
      (item) => item.subject === CUSTOM_FIELD_SUBJECT && item.reason === "invalid",
    );
    if (invalid) {
      throw new CustomFieldError("invalid", {}, { issues: (invalid.issues ?? []).map(apiIssue) });
    }
    const valueCount = result.items.filter((item) => item.op === "unset_custom").length;
    return { ...result, model, valueCount };
  }

  async function list(actor: Actor, subject: string): Promise<CustomFieldDefinition[]> {
    modelOf(subject);
    const rows = await withActor(actor, (tx) => readDefinitions(tx, { subject }));
    return rows.filter((row) => row.deleted_at === null).map((row) => toDefinition(row.id, row));
  }

  const update = (id: string, patch: Record<string, unknown>): PlanRequest => ({
    op: "update",
    subject: CUSTOM_FIELD_SUBJECT,
    id,
    patch,
  });

  const summary = (
    action: string,
    field: CustomFieldDefinition | { key: string; subject: string },
  ) => ({
    key: `operations.summary.customField.${action}`,
    params: { field: field.key, model: field.subject },
  });

  return {
    async managedModels(actor) {
      if (!(await can(actor, CUSTOM_FIELDS_CAPABILITY, "write"))) return [];
      const managed: ManagedModel[] = [];
      for (const definition of models.all()) {
        if (definition.subject === CUSTOM_FIELD_SUBJECT || !adapters.get(definition.subject)) {
          continue;
        }
        if (await can(actor, definition.subject, "write")) {
          managed.push({ subject: definition.subject, label: definition.label });
        }
      }
      return managed;
    },

    list,

    get: load,

    async valueCount(actor, subject, key, value) {
      modelOf(subject);
      return withActor(actor, (tx) => countIn(tx, subject, key, value));
    },

    async previewCreate(actor, input) {
      const parsed = inputSchema.safeParse(input);
      if (!parsed.success) throw shapeError(parsed.error);
      const { subject, key } = parsed.data;
      await requireManage(actor, subject);
      const position = await withActor(actor, async (tx) => {
        const [taken] = await tx`
          select 1 from app.core_custom_fields where subject = ${subject} and key = ${key}
        `;
        // Archived and deleted fields keep their key: it is never reused (11.1).
        if (taken) {
          throw new CustomFieldError(
            "key_taken",
            { key },
            { issues: [{ field: "key", messageKey: "customFields.errors.keyTaken" }] },
          );
        }
        const [held] = await tx<{ count: number }[]>`
          select count(*)::int as count from app.core_custom_fields
          where subject = ${subject} and deleted_at is null
        `;
        if ((held?.count ?? 0) >= MAX_CUSTOM_FIELDS) {
          throw new CustomFieldError("too_many_fields", { max: MAX_CUSTOM_FIELDS });
        }
        const [last] = await tx<{ next: number }[]>`
          select coalesce(max(position) + 1, 0)::int as next
          from app.core_custom_fields where subject = ${subject}
        `;
        return last?.next ?? 0;
      });
      return preview(actor, subject, summary("created", { key, subject }), [
        {
          op: "create",
          subject: CUSTOM_FIELD_SUBJECT,
          values: { subject, key, ...toColumns(parsed.data), position },
        },
      ]);
    },

    async previewUpdate(actor, id, patch) {
      const field = await load(actor, id);
      await requireManage(actor, field.subject);
      const parsed = patchSchema.safeParse(patch);
      if (!parsed.success) throw shapeError(parsed.error);
      const changesWanted = parsed.data;
      await withActor(actor, async (tx) => {
        // The type changes only while no record holds a value (create a new field instead).
        if (changesWanted.type !== undefined && changesWanted.type !== field.type) {
          if ((await countIn(tx, field.subject, field.key)) > 0) {
            throw new CustomFieldError(
              "type_locked",
              { key: field.key },
              { issues: [{ field: "type", messageKey: "customFields.errors.typeLocked" }] },
            );
          }
        }
        // An option's value never changes once used: removing or renaming it is refused.
        if (changesWanted.options) {
          const kept = new Set(changesWanted.options.map((o) => o.value.trim()));
          for (const old of field.options) {
            if (kept.has(old.value)) continue;
            const value = field.type === "multichoice" ? [old.value] : old.value;
            if ((await countIn(tx, field.subject, field.key, value)) > 0) {
              throw new CustomFieldError(
                "option_in_use",
                { value: old.value },
                { issues: [{ field: "options", messageKey: "customFields.errors.optionInUse" }] },
              );
            }
          }
        }
      });
      return preview(actor, field.subject, summary("updated", field), [
        update(id, toColumns(changesWanted)),
      ]);
    },

    async previewArchive(actor, id) {
      const field = await load(actor, id);
      await requireManage(actor, field.subject);
      if (field.archivedAt) throw new CustomFieldError("no_change", { key: field.key });
      return preview(actor, field.subject, summary("archived", field), [
        update(id, { archived_at: now() }),
      ]);
    },

    async previewRestore(actor, id) {
      const field = await load(actor, id);
      await requireManage(actor, field.subject);
      if (!field.archivedAt) throw new CustomFieldError("no_change", { key: field.key });
      return preview(actor, field.subject, summary("restored", field), [
        update(id, { archived_at: null }),
      ]);
    },

    async previewMove(actor, id, direction) {
      const field = await load(actor, id);
      await requireManage(actor, field.subject);
      const active = (await list(actor, field.subject)).filter((f) => !f.archivedAt);
      const index = active.findIndex((candidate) => candidate.id === id);
      const target = direction === "up" ? index - 1 : index + 1;
      const moving = active[index];
      const other = active[target];
      if (!moving || !other) throw new CustomFieldError("first_or_last", { key: field.key });
      const order = [...active];
      order[index] = other;
      order[target] = moving;
      // Positions become 0…n-1 in the new order: only the fields that move are written.
      const requests = order
        .map((candidate, position) =>
          candidate.position === position ? null : update(candidate.id, { position }),
        )
        .filter((request): request is PlanRequest => request !== null);
      return preview(actor, field.subject, summary("moved", field), requests);
    },

    async previewDelete(actor, id) {
      const field = await load(actor, id);
      const model = await requireManage(actor, field.subject);
      // Deleting data for good is the admin's, in person (app.can: delete on core.custom_field).
      await requirePermission(actor, CUSTOM_FIELD_SUBJECT, "delete");
      // Archive first: it is reversible, and no new value can arrive while values are removed.
      if (!field.archivedAt) throw new CustomFieldError("not_archived", { key: field.key });
      const holders = await withActor(actor, (tx) =>
        runQuery<{ id: string }>(
          tx,
          sql`select ${ident("t", idColumnOf(model))}::text as id from ${ident(model.table)} as t
            where t.custom ? ${field.key}::text order by 1`,
        ),
      );
      if (holders.length >= MAX_CHANGE_ITEMS) {
        throw new CustomFieldError("too_many_values", { count: holders.length });
      }
      // The definition first: the field leaves every surface at once; the values follow in
      // batches (13.3). Undo restores both from the audit before-values (3.6).
      return preview(actor, field.subject, summary("deleted", field), [
        update(id, { deleted_at: now() }),
        ...holders.map((holder): PlanRequest => ({
          op: "unset_custom",
          subject: field.subject,
          id: holder.id,
          keys: [field.key],
        })),
      ]);
    },

    // The engine's apply refreshes the cached schemas after a definition write.
    apply: (actor, token, count) => changes.apply(actor, token, count),
  };
}
