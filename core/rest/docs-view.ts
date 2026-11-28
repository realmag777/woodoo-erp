// The human-readable REST docs at /api/docs (DIRECTRICES 10.6): the OpenAPI document turned into
// what the server-rendered page shows — the rules (the document's description, in paragraphs
// with **bold** and `code` runs), every endpoint, and every model's fields. No script, no inline
// style: the page renders under the app's CSP like any other page. Pure, no server code.

export type TextRun = { readonly kind: "text" | "bold" | "code"; readonly text: string };

export interface DocsEndpoint {
  readonly method: string;
  readonly path: string;
  readonly summary: string;
}

export interface DocsField {
  readonly key: string;
  readonly type: string;
  readonly required: boolean;
  readonly readOnly: boolean;
  readonly custom: boolean;
  /** Choices, the unit of money, a relation's model, a format. */
  readonly notes: string;
}

export interface DocsModel {
  readonly subject: string;
  readonly label: string;
  readonly path: string;
  readonly fields: readonly DocsField[];
}

export interface DocsView {
  readonly rules: readonly (readonly TextRun[])[];
  readonly endpoints: readonly DocsEndpoint[];
  readonly models: readonly DocsModel[];
}

type Json = Record<string, unknown>;

const methods = ["get", "post", "patch", "put", "delete"] as const;

/** One paragraph of the description as runs: `**bold**` and `` `code` ``. */
export function textRuns(paragraph: string): TextRun[] {
  const runs: TextRun[] = [];
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0;
  for (const match of paragraph.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > last) runs.push({ kind: "text", text: paragraph.slice(last, index) });
    runs.push(
      match[1] !== undefined
        ? { kind: "bold", text: match[1] }
        : { kind: "code", text: match[2] as string },
    );
    last = index + match[0].length;
  }
  if (last < paragraph.length) runs.push({ kind: "text", text: paragraph.slice(last) });
  return runs;
}

function typeOf(schema: Json): string {
  const type = Array.isArray(schema.type)
    ? schema.type.filter((part) => part !== "null").join(" | ")
    : String(schema.type ?? "");
  if (type === "array") {
    const items = (schema.items ?? {}) as Json;
    return `array of ${typeOf(items)}`;
  }
  return type;
}

function notesOf(schema: Json): string {
  const notes: string[] = [];
  const enumOf = (value: unknown) =>
    Array.isArray(value) && value.length > 0 ? value.join(", ") : null;
  const choices = enumOf(schema.enum) ?? enumOf((schema.items as Json | undefined)?.enum);
  if (choices) notes.push(choices);
  if (schema["x-unit"]) notes.push(`${String(schema["x-unit"])} (${String(schema["x-currency"])})`);
  if (schema["x-relation"]) notes.push(`→ ${String(schema["x-relation"])}`);
  if (typeof schema.format === "string" && !schema["x-relation"]) notes.push(schema.format);
  if (typeof schema.maxLength === "number") notes.push(`≤ ${schema.maxLength}`);
  return notes.join(" · ");
}

/** The page's view of an OpenAPI document built by core/rest/openapi.ts. */
export function docsView(document: Json): DocsView {
  const info = (document.info ?? {}) as Json;
  const rules = String(info.description ?? "")
    .split("\n\n")
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0)
    .map(textRuns);

  const paths = (document.paths ?? {}) as Record<string, Json>;
  const endpoints: DocsEndpoint[] = [];
  for (const [path, item] of Object.entries(paths)) {
    for (const method of methods) {
      const operation = item[method] as Json | undefined;
      if (!operation) continue;
      endpoints.push({
        method: method.toUpperCase(),
        path,
        summary: String(operation.summary ?? ""),
      });
    }
  }

  const schemas = ((document.components as Json | undefined)?.schemas ?? {}) as Record<
    string,
    Json
  >;
  const models: DocsModel[] = [];
  for (const [path, item] of Object.entries(paths)) {
    const list = item.get as Json | undefined;
    const read = (
      (
        (
          ((list?.responses as Json | undefined)?.["200"] as Json | undefined)?.content as
            Json | undefined
        )?.["application/json"] as Json | undefined
      )?.schema as Json | undefined
    )?.properties as Json | undefined;
    const reference = ((read?.data as Json | undefined)?.items as Json | undefined)?.$ref;
    if (typeof reference !== "string") continue;
    const subject = reference.split("/").pop() as string;
    const schema = schemas[subject];
    if (!schema) continue;
    const create = schemas[`${subject}.create`];
    const required = new Set((create?.required as string[] | undefined) ?? []);
    const properties = (schema.properties ?? {}) as Record<string, Json>;
    models.push({
      subject,
      label: String((list?.tags as string[] | undefined)?.[0] ?? subject),
      path,
      fields: Object.entries(properties).map(([key, property]) => ({
        key,
        type: typeOf(property),
        required: required.has(key),
        readOnly: property.readOnly === true,
        custom: property["x-custom-field"] === true,
        notes: notesOf(property),
      })),
    });
  }
  return { rules, endpoints, models };
}
