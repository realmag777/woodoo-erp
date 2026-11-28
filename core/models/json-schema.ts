// The JSON Schema of a model for one actor (DIRECTRICES 1.6, 11.2): built from the effective
// schema — built-in fields plus active custom fields, minus what the actor may not see — with
// each field's schema from the field type registry. REST validation, OpenAPI (stage 8) and the
// MCP tool input schemas (stage 7) are generated from it per request, so a custom field appears
// in them without a deploy.
import { jsonSchema, type JsonSchema } from "../fields/registry";
import type { LabelSource, ResolvedField } from "../fields/types";

import type { ModelSchema } from "./resolver";

/** read: a record as returned; create: a new record's input; update: a patch. */
export type JsonSchemaMode = "read" | "create" | "update";

export const JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";

function property(field: ResolvedField, label?: (source: LabelSource) => string): JsonSchema {
  return {
    ...jsonSchema(field),
    ...(label ? { title: label(field.label) } : {}),
    ...(field.help && label ? { description: label(field.help) } : {}),
    ...(field.custom ? { "x-custom-field": true } : {}),
    ...(!field.writable ? { readOnly: true } : {}),
  };
}

/** The model's JSON Schema; `label` adds titles in the active language. */
export function modelJsonSchema(
  schema: Pick<ModelSchema, "subject" | "fields">,
  mode: JsonSchemaMode = "read",
  label?: (source: LabelSource) => string,
): JsonSchema {
  const fields = mode === "read" ? schema.fields : schema.fields.filter((field) => field.writable);
  const properties: Record<string, JsonSchema> = {};
  if (mode === "read") properties.id = { type: "string", format: "uuid", readOnly: true };
  for (const field of fields) properties[field.key] = property(field, label);
  const required =
    mode === "create"
      ? fields
          .filter(
            (field) =>
              field.required && (field.defaultValue === undefined || field.defaultValue === null),
          )
          .map((field) => field.key)
      : mode === "read"
        ? ["id"]
        : [];
  return {
    $schema: JSON_SCHEMA_DIALECT,
    title: schema.subject,
    type: "object",
    properties,
    ...(required.length > 0 ? { required } : {}),
    // Input takes only these fields; a record may gain fields as custom fields are added.
    ...(mode === "read" ? {} : { additionalProperties: false }),
  };
}
