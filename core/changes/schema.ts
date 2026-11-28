// Zod schemas of change sets (DIRECTRICES 2.5): the input a caller sends, and the planned change
// set stored in a preview (parsed again at apply — the database row is not trusted blindly).
import { z } from "zod";

import { SUBJECT_MAX_LENGTH, subjectPattern } from "../models/subject";

/** Records per change set: a bulk selection or an MCP call never exceeds this. */
export const MAX_CHANGE_ITEMS = 10_000;

/**
 * The only kinds a caller of `preview` may name: the generic ones. Every other kind comes from
 * its own path — an undo from previewUndo, a custom field change from the custom field service,
 * a module's own kind (`sales_confirm`, which may write `serviceOnly` fields) from
 * `previewPlan` — so no REST or MCP input can pass one through (carried over from 7b).
 */
export const GENERIC_KINDS = ["save", "bulk"] as const;

const name = /^[a-z][a-z0-9_]*$/;
const subject = z.string().max(SUBJECT_MAX_LENGTH).regex(subjectPattern);
const kind = z.string().max(64).regex(name);
const values = z.record(z.string().max(63).regex(name), z.unknown());

export const summarySchema = z.strictObject({
  key: z
    .string()
    .max(120)
    .regex(/^[a-zA-Z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/),
  params: z.record(z.string().max(40), z.union([z.string().max(200), z.number()])).optional(),
  fields: z.array(z.string().max(63).regex(name)).max(50).optional(),
});

const updateInput = z.strictObject({
  op: z.literal("update"),
  subject: subject.optional(),
  id: z.uuid(),
  patch: values.refine((patch) => Object.keys(patch).length > 0, "empty patch"),
  expected: values.optional(),
  expectedVersion: z
    .string()
    .regex(/^[0-9]{1,20}$/)
    .optional(),
});
const createInput = z.strictObject({
  op: z.literal("create"),
  subject: subject.optional(),
  values,
});
const deleteInput = z.strictObject({
  op: z.literal("delete"),
  subject: subject.optional(),
  id: z.uuid(),
});

export const changeItemSchema = z.discriminatedUnion("op", [updateInput, createInput, deleteInput]);

export const changeSetSchema = z
  .strictObject({
    subject,
    kind: z.enum(GENERIC_KINDS).optional(),
    summary: summarySchema.optional(),
    unchangedOnly: z.boolean().optional(),
    items: z.array(changeItemSchema).min(1).max(MAX_CHANGE_ITEMS),
  })
  .superRefine((changeSet, ctx) => {
    // One change per record: two edits of one record in one set would hide each other.
    const seen = new Set<string>();
    changeSet.items.forEach((item, index) => {
      if (item.op === "create") return;
      const key = `${item.subject ?? changeSet.subject}:${item.id}`;
      if (seen.has(key)) {
        ctx.addIssue({ code: "custom", path: ["items", index, "id"], message: "duplicate record" });
      }
      seen.add(key);
    });
  });

export type ParsedChangeSet = z.infer<typeof changeSetSchema>;

const plannedItemSchema = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("update"), subject, id: z.uuid(), patch: values, before: values }),
  z.strictObject({ op: z.literal("create"), subject, values, id: z.uuid().optional() }),
  z.strictObject({ op: z.literal("delete"), subject, id: z.uuid() }),
  z.strictObject({ op: z.literal("restore"), subject, id: z.uuid(), values }),
  z.strictObject({ op: z.literal("cancel_create"), subject, id: z.uuid() }),
  z.strictObject({
    op: z.literal("restore_custom"),
    subject,
    id: z.uuid(),
    values: z.strictObject({ custom: z.record(z.string().max(40).regex(name), z.unknown()) }),
  }),
  z.strictObject({
    op: z.literal("unset_custom"),
    subject,
    id: z.uuid(),
    keys: z.array(z.string().max(40).regex(name)).min(1).max(50),
  }),
]);

export const plannedChangeSetSchema = z.strictObject({
  kind,
  subject,
  summary: summarySchema,
  undoOf: z.uuid().optional(),
  unchangedOnly: z.literal(true).optional(),
  items: z
    .array(plannedItemSchema)
    .min(1)
    .max(MAX_CHANGE_ITEMS * 2),
});

/** Paths of the issues of a failed parse, for a typed refusal (never the raw messages). */
export function issuePaths(error: z.ZodError): string[] {
  return [...new Set(error.issues.map((issue) => issue.path.join(".") || issue.code))].slice(0, 20);
}
