// Server logic of the Settings page of custom fields (DIRECTRICES 2.4, 2.5, 4.1, 11): page data
// for the signed-in person, previews of definition changes as localized text, and apply. The
// app wraps these in server actions after authentication and the same-origin check; the service
// and RLS check every right again.
import "server-only";

import { z } from "zod";

import { ChangeError } from "../changes";
import type { FieldChange } from "../changes/types";
import type { Actor } from "../db";
import type { Engine } from "../engine";
import { defaultLocale, locales } from "../i18n/config";
import { logger } from "../logger";
import { can } from "../permissions/can";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";
import type { ViewContext } from "../views/format";
import { errorText } from "../views/record-actions";

import { describeDefinitionChanges } from "./describe";
import { CustomFieldError, customFieldErrorMessageKeys } from "./errors";
import type { CustomFieldPreview } from "./service";
import {
  CUSTOM_FIELD_SUBJECT,
  MAX_CUSTOM_FIELDS,
  missingLabelLanguages,
  type CustomFieldDefinition,
  type LocalizedText,
} from "./types";
import type {
  CustomFieldApplyView,
  CustomFieldPreviewView,
  CustomFieldRowView,
  CustomFieldsPageData,
} from "./view-types";

const log = logger.child({ area: "custom-fields" });

function languageName(code: string): string {
  return new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
}

function rowView(field: CustomFieldDefinition, context: ViewContext): CustomFieldRowView {
  return {
    id: field.id,
    key: field.key,
    label: context.label(field.labels),
    typeLabel: context.t(`customFields.types.${field.type}`),
    archived: field.archivedAt !== null,
    missingLanguages: missingLabelLanguages(field, locales).map(languageName),
    draft: {
      type: field.type,
      labels: field.labels,
      help: field.help,
      required: field.required,
      defaultValue: field.defaultValue,
      options: field.options,
      showInList: field.showInList,
      searchable: field.searchable,
    },
  };
}

/** The page data, or null when the person may manage no model's fields. */
export async function customFieldsPageData(
  engine: Engine,
  actor: Actor,
  requested: unknown,
  context: ViewContext,
): Promise<CustomFieldsPageData | null> {
  const models = await engine.customFields.managedModels(actor);
  if (models.length === 0) return null;
  const selected =
    models.find((model) => model.subject === requested) ?? (models[0] as (typeof models)[number]);
  const fields = await engine.customFields.list(actor, selected.subject);
  return {
    models: models.map((model) => ({
      subject: model.subject,
      label: context.label(model.label.plural),
    })),
    subject: selected.subject,
    modelLabel: context.label(selected.label.plural),
    active: fields.filter((field) => !field.archivedAt).map((field) => rowView(field, context)),
    archived: fields.filter((field) => field.archivedAt).map((field) => rowView(field, context)),
    canDelete: await can(actor, CUSTOM_FIELD_SUBJECT, "delete"),
    languages: locales.map((code) => ({ code, name: languageName(code) })),
    defaultLanguage: defaultLocale,
  };
}

const localized = z.record(z.string().max(5), z.string().max(1000));
const draft = z.strictObject({
  type: z.string().max(20),
  labels: localized,
  help: localized,
  required: z.boolean(),
  defaultValue: z.unknown(),
  options: z.array(z.strictObject({ value: z.string().max(80), labels: localized })).max(100),
  showInList: z.boolean(),
  searchable: z.boolean(),
});
const id = z.uuid();
const requestSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("create"),
    subject: z.string().max(64),
    key: z.string().max(80),
    draft,
  }),
  z.strictObject({ action: z.literal("update"), id, draft: draft.partial() }),
  z.strictObject({ action: z.enum(["archive", "restore", "delete"]), id }),
  z.strictObject({ action: z.literal("move"), id, direction: z.enum(["up", "down"]) }),
]);

function previewOf(engine: Engine, actor: Actor, input: z.infer<typeof requestSchema>) {
  const service = engine.customFields;
  switch (input.action) {
    case "create":
      return service.previewCreate(actor, {
        subject: input.subject,
        key: input.key,
        ...input.draft,
      });
    case "update":
      return service.previewUpdate(actor, input.id, input.draft);
    case "archive":
      return service.previewArchive(actor, input.id);
    case "restore":
      return service.previewRestore(actor, input.id);
    case "delete":
      return service.previewDelete(actor, input.id);
    case "move":
      return service.previewMove(actor, input.id, input.direction);
  }
}

/** A refusal as localized text, with field problems under their inputs. */
function refusal(error: unknown, context: ViewContext): CustomFieldPreviewView {
  if (error instanceof CustomFieldError) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of error.issues) {
      (fieldErrors[issue.field] ??= []).push(context.t(issue.messageKey));
    }
    const params = Object.fromEntries(
      Object.entries(error.params).filter(([, value]) => typeof value !== "object"),
    ) as Record<string, string | number>;
    return {
      status: "error",
      message: context.t(error.messageKey, params),
      ...(error.issues.length > 0 ? { fieldErrors } : {}),
    };
  }
  if (
    error instanceof PermissionError ||
    error instanceof RecordError ||
    error instanceof ChangeError
  ) {
    return { status: "error", message: errorText(error, context) };
  }
  log.error("custom field preview failed", { error });
  return { status: "error", message: context.t("views.errors.generic") };
}

/** The label of a field being created (it has no stored title yet). */
function newLabel(changes: readonly FieldChange[], context: ViewContext): string | undefined {
  const labels = changes.find((change) => change.field === "labels")?.after;
  return labels && typeof labels === "object" ? context.label(labels as LocalizedText) : undefined;
}

function previewView(
  preview: CustomFieldPreview,
  engine: Engine,
  context: ViewContext,
): CustomFieldPreviewView {
  if (!preview.token || preview.count === 0) {
    return { status: "nothing", message: context.t("errors.customFields.noChange") };
  }
  const items = preview.items
    .filter((item) => item.subject === CUSTOM_FIELD_SUBJECT)
    .map((item) => ({
      title: item.title ?? newLabel(item.changes, context) ?? context.t("customFields.singular"),
      changes: describeDefinitionChanges(item.changes, context),
    }));
  if (preview.valueCount > 0) {
    const model = engine.models.get(preview.model);
    items.push({
      title: model ? context.label(model.label.plural) : preview.model,
      changes: [
        {
          field: context.t("customFields.review.values"),
          before: context.t("customFields.review.valuesHeld", { count: preview.valueCount }),
          after: context.t("customFields.review.valuesRemoved"),
        },
      ],
    });
  }
  return {
    status: "ready",
    token: preview.token,
    count: preview.count,
    valueCount: preview.valueCount,
    items,
  };
}

export async function previewCustomFieldForView(
  engine: Engine,
  actor: Actor,
  input: unknown,
  context: ViewContext,
): Promise<CustomFieldPreviewView> {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: context.t("views.errors.generic") };
  try {
    return previewView(await previewOf(engine, actor, parsed.data), engine, context);
  } catch (error) {
    return refusal(error, context);
  }
}

const applySchema = z.strictObject({
  token: z.string().min(16).max(200),
  count: z.number().int().min(1).max(100_000),
  action: z.enum(["create", "update", "archive", "restore", "delete", "move"]),
});

export async function applyCustomFieldForView(
  engine: Engine,
  actor: Actor,
  input: unknown,
  context: ViewContext,
): Promise<CustomFieldApplyView> {
  const parsed = applySchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: context.t("views.errors.generic") };
  try {
    const result = await engine.customFields.apply(actor, parsed.data.token, parsed.data.count);
    if (result.status !== "applied") {
      // The limit per model, reached between preview and apply (a concurrent creation): the
      // database names it (constraint core_custom_fields_limit), so say so.
      const tooMany = result.failed.some(
        (item) => item.reason === customFieldErrorMessageKeys.too_many_fields,
      );
      return {
        status: "error",
        message: tooMany
          ? context.t(customFieldErrorMessageKeys.too_many_fields, { max: MAX_CUSTOM_FIELDS })
          : context.t("customFields.review.partial"),
      };
    }
    return {
      status: "applied",
      operationId: result.operationId,
      message: context.t(`customFields.done.${parsed.data.action}`),
    };
  } catch (error) {
    const view = refusal(error, context);
    return { status: "error", message: view.status === "error" ? view.message : "" };
  }
}
