// What a previewed write says to an API client, MCP and REST alike (DIRECTRICES 6.3, 10.9, 13.1):
// the records by field key with before → after, what is left out and why, side effects, later
// changes an undo would overwrite, and the token with the exact count. Fields the actor may not
// see (`visibleTo`) are never named. Each gateway wraps it in its own answer.
import "server-only";

import type { PreviewResult, UndoPreviewResult } from "../changes/types";
import type { Actor } from "../db";
import type { Engine } from "../engine";
import type { ModelSchema } from "../models/resolver";
import type { ViewContext } from "../views/format";

/** String and number params only (what the translator takes). */
export function plainParams(
  params: Readonly<Record<string, unknown>>,
): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(params).filter(
      (entry): entry is [string, string | number] =>
        typeof entry[1] === "string" || typeof entry[1] === "number",
    ),
  );
}

/** Field keys by stored column, for the subjects of a preview (visible fields only). */
async function schemasOf(
  engine: Engine,
  actor: Actor,
  subjects: readonly string[],
): Promise<Map<string, ModelSchema | null>> {
  const schemas = new Map<string, ModelSchema | null>();
  for (const subject of subjects) {
    schemas.set(
      subject,
      engine.models.get(subject)
        ? await engine.resolver.getModelSchema(subject, actor).catch(() => null)
        : null,
    );
  }
  return schemas;
}

export interface ChangeView {
  readonly field: string;
  readonly before: unknown;
  readonly after: unknown;
}

/**
 * A planned change by field key: columns become their field's key, `custom` becomes one change
 * per custom key, and a column the actor may not see (`visibleTo`) is left out. Subjects without
 * a model (custom field definitions) keep their column names.
 */
function changesByField(
  schema: ModelSchema | null,
  changes: readonly { field: string; before: unknown; after: unknown }[],
): ChangeView[] {
  const views: ChangeView[] = [];
  for (const change of changes) {
    if (!schema) {
      views.push(change);
      continue;
    }
    if (change.field === "custom") {
      const before = (change.before ?? {}) as Record<string, unknown>;
      const after = (change.after ?? {}) as Record<string, unknown>;
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (!schema.field(key)) continue;
        if (JSON.stringify(before[key] ?? null) === JSON.stringify(after[key] ?? null)) continue;
        views.push({ field: key, before: before[key] ?? null, after: after[key] ?? null });
      }
      continue;
    }
    if (change.field === "deleted_at") {
      views.push({
        field: "deleted",
        before: change.before !== null,
        after: change.after !== null,
      });
      continue;
    }
    const field = schema.fields.find(
      (candidate) =>
        candidate.storage.kind === "column" && candidate.storage.column === change.field,
    );
    if (field) views.push({ field: field.key, before: change.before, after: change.after });
  }
  return views;
}

export interface PreviewContent {
  /** A token and at least one record to apply. */
  readonly ready: boolean;
  readonly token: string | null;
  readonly count: number;
  readonly expiresAt: string | null;
  readonly records: readonly Readonly<Record<string, unknown>>[];
  readonly excluded: readonly Readonly<Record<string, unknown>>[];
  readonly sideEffects: readonly string[];
  readonly overwrites: readonly Readonly<Record<string, unknown>>[];
}

/** The content of a preview (a write, a bulk change, a module action or an undo). */
export async function previewContent(
  engine: Engine,
  actor: Actor,
  preview: PreviewResult | UndoPreviewResult,
  context: ViewContext,
): Promise<PreviewContent> {
  const subjects = [
    ...new Set([...preview.items, ...preview.excluded].map((item) => item.subject)),
  ];
  const schemas = await schemasOf(engine, actor, subjects);
  const records = preview.items.map((item) => ({
    model: item.subject,
    action: item.op,
    id: item.id,
    ...(item.title ? { title: item.title } : {}),
    changes: changesByField(schemas.get(item.subject) ?? null, item.changes),
    ...(item.changedSinceLoaded ? { changed_since_loaded: true } : {}),
  }));
  const excluded = preview.excluded.map((item) => ({
    model: item.subject,
    id: item.id,
    reason: item.reason,
    message: context.t(item.messageKey, plainParams(item.params ?? {})),
    ...(item.issues && item.issues.length > 0
      ? {
          issues: item.issues.map((issue) => ({
            field: issue.field,
            message: context.t(issue.messageKey, plainParams(issue.params ?? {})),
          })),
        }
      : {}),
  }));
  const sideEffects = preview.sideEffects.map((effect) =>
    context.t(effect.messageKey, plainParams(effect.params ?? {})),
  );
  const overwrites =
    "overwrites" in preview
      ? preview.overwrites.map((warning) => ({
          model: warning.subject,
          id: warning.recordId,
          ...(warning.title ? { title: warning.title } : {}),
          fields: warning.fields,
        }))
      : [];
  const ready = preview.token !== null && preview.count > 0;
  return {
    ready,
    token: ready ? preview.token : null,
    count: ready ? preview.count : 0,
    expiresAt: ready ? (preview.expiresAt?.toISOString() ?? null) : null,
    records,
    excluded,
    sideEffects,
    overwrites,
  };
}
