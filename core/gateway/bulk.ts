// A bulk change asked through an API (DIRECTRICES 13.1, 10.9): one operation on the records of a
// filter or a selection of one model, previewed through the change-set engine — MCP's
// `bulk_preview` and REST's `POST /api/v1/bulk/preview` both call it. Every parameter is checked
// here, whatever the client sent: a writable target that takes the operation, a copy from a
// field the actor sees that is compatible, at most BULK_MAX_RECORDS records (a filter resolved by
// the data service, as the actor). Values are computed from what the preview shows, so the apply
// is refused when a record changed since (`unchangedOnly`).
import "server-only";

import { z } from "zod";

import {
  applyOperation,
  compatible,
  operationsFor,
  operationSummary,
  roundingEndings,
} from "../changes/bulk-ops";
import type { BulkOperation } from "../changes/bulk-ops";
import type { PreviewResult } from "../changes/types";
import type { Actor } from "../db";
import type { Engine } from "../engine";
import { filterOperators } from "../fields/types";
import { bulkField } from "../views/bulk/service";
import { BULK_MAX_RECORDS } from "../views/bulk/types";
import type { ViewContext } from "../views/format";

import { centsFilters } from "./money";
import { ToolRefusal } from "./refusal";

const fieldKey = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const valueArg = z.union([
  z.string().max(10_000),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.string().max(200)).max(100),
]);
const operationArg = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("set"), field: fieldKey, value: valueArg }),
  z.strictObject({
    op: z.literal("adjust"),
    field: fieldKey,
    by: z.enum(["amount", "percent"]),
    amount: z.number().finite().gte(-1e12).lte(1e12),
  }),
  z.strictObject({ op: z.literal("round"), field: fieldKey, ending: z.enum(roundingEndings) }),
  z.strictObject({ op: z.literal("copy"), from: fieldKey, to: fieldKey }),
  z.strictObject({
    op: z.literal("replace"),
    field: fieldKey,
    find: z.string().min(1).max(200),
    replace: z.string().max(200),
    case_sensitive: z.boolean().default(false),
  }),
]);

/** The arguments of a bulk change (validated on the server, 2.5). */
export const bulkArgs = z
  .strictObject({
    model: z.string().max(64),
    q: z.string().max(200).optional(),
    filters: z
      .array(
        z.strictObject({
          field: z.string().max(64),
          operator: z.enum(filterOperators),
          values: z.array(z.string().max(200)).max(50).default([]),
        }),
      )
      .max(20)
      .optional(),
    ids: z.array(z.uuid()).min(1).max(BULK_MAX_RECORDS).optional(),
    operation: operationArg,
  })
  .refine((args) => args.ids !== undefined || args.q !== undefined || args.filters !== undefined, {
    message: "give ids, q or filters",
    path: ["filters"],
  });

/** The JSON Schema of the arguments, for the MCP tool and the OpenAPI document. */
export function bulkInputSchema(models: readonly string[]) {
  return {
    type: "object" as const,
    properties: {
      model: { type: "string", enum: [...models] },
      q: { type: "string", maxLength: 200 },
      filters: {
        type: "array",
        maxItems: 20,
        description:
          'As in the model\'s list: all must match; money in integer cents ("1250" = 12.50).',
        items: {
          type: "object",
          properties: {
            field: { type: "string" },
            operator: { type: "string", enum: [...filterOperators] },
            values: { type: "array", items: { type: "string" } },
          },
          required: ["field", "operator"],
          additionalProperties: false,
        },
      },
      ids: { type: "array", items: { type: "string", format: "uuid" } },
      operation: {
        type: "object",
        description:
          'One of: {"op":"set","field","value"}, {"op":"adjust","field","by":"amount"|' +
          '"percent","amount"}, {"op":"round","field","ending":"99"|"95"|"00"}, ' +
          '{"op":"copy","from","to"}, {"op":"replace","field","find","replace",' +
          '"case_sensitive"}.',
        properties: {
          op: { type: "string", enum: ["set", "adjust", "round", "copy", "replace"] },
        },
        required: ["op"],
      },
    },
    required: ["model", "operation"],
    additionalProperties: false,
  };
}

/** What a bulk request comes to: nothing to change, or a preview with its token. */
export type BulkPreviewOutcome = {
  readonly model: string;
  /** Records the filter or selection matched. */
  readonly matched: number;
  /** Records the operation leaves alone, with the reason (e.g. a price of 0 is not rounded). */
  readonly skipped: readonly { readonly id: string; readonly reason: string }[];
} & ({ readonly kind: "nothing" } | { readonly kind: "preview"; readonly preview: PreviewResult });

/**
 * Previews one bulk operation for `actor` on one of `models` (the ones it may change in bulk:
 * write on the model and the `bulk` capability, no `serviceWrites`). ToolRefusal on a refused
 * request; the change-set engine checks the rights again.
 */
export async function previewBulk(
  engine: Engine,
  actor: Actor,
  context: ViewContext,
  models: readonly string[],
  input: unknown,
): Promise<BulkPreviewOutcome> {
  const args = bulkArgs.parse(input);
  if (!models.includes(args.model)) {
    throw new ToolRefusal("forbidden", "This key cannot change this model in bulk.");
  }
  const schema = await engine.resolver.getModelSchema(args.model, actor);
  const operation: BulkOperation =
    args.operation.op === "replace"
      ? {
          op: "replace",
          field: args.operation.field,
          find: args.operation.find,
          replace: args.operation.replace,
          caseSensitive: args.operation.case_sensitive,
        }
      : args.operation;
  const writable = new Map(
    schema.fields.filter((field) => field.writable).map((field) => [field.key, bulkField(field)]),
  );
  const readable = new Map(schema.fields.map((field) => [field.key, bulkField(field)]));
  const target = operation.op === "copy" ? operation.to : operation.field;
  const field = writable.get(target);
  if (!field || !operationsFor(field).includes(operation.op)) {
    throw new ToolRefusal(
      "invalid_input",
      `The field "${target}" cannot take the operation "${operation.op}".`,
    );
  }
  if (operation.op === "copy") {
    const source = readable.get(operation.from);
    if (!source || !compatible(source, field)) {
      throw new ToolRefusal("invalid_input", "These fields are not compatible for a copy.");
    }
  }
  const found = await engine.data.matching(
    actor,
    args.model,
    {
      ...(args.q !== undefined || args.filters !== undefined
        ? {
            query: {
              ...(args.q ? { q: args.q } : {}),
              // Money in integer cents, as in the model's list (round 2 L03).
              filters: centsFilters(schema, args.filters ?? []),
            },
          }
        : {}),
      ...(args.ids ? { ids: args.ids } : {}),
    },
    BULK_MAX_RECORDS,
  );
  if (found.more) {
    throw new ToolRefusal(
      "too_many",
      `More than ${BULK_MAX_RECORDS} records match: narrow the filter.`,
    );
  }
  const skipped: { id: string; reason: string }[] = [];
  const items = found.rows.flatMap((row) => {
    const result = applyOperation(operation, readable, row.values);
    if (!result.change) {
      if (result.reason) skipped.push({ id: row.id, reason: context.t(result.reason) });
      return [];
    }
    return [
      {
        op: "update" as const,
        id: row.id,
        patch: { [result.field]: result.value },
        expectedVersion: row.version,
      },
    ];
  });
  const base = { model: args.model, matched: found.rows.length, skipped };
  if (items.length === 0) return { ...base, kind: "nothing" };
  const preview = await engine.changes.preview(actor, {
    subject: args.model,
    kind: "bulk",
    // What the operation did ("Sale price +5 %"), field keys read in each viewer's language.
    summary: operationSummary(operation, field),
    // Values computed from what the preview showed are never applied over a later write.
    unchangedOnly: true,
    items,
  });
  return { ...base, kind: "preview", preview };
}
