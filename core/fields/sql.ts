// A tiny SQL fragment builder for the queries the model engine composes at runtime (lists,
// filters, sort, search, CSV — DIRECTRICES 1.6, 14.2). Three kinds of pieces:
// - parameters: every interpolated value becomes `$n`, sent separately, never spliced in;
// - identifiers: only through `ident()`, checked against a strict pattern and double-quoted;
//   they come from model definitions (code), never from a request;
// - trusted SQL: `trusted()` text written in code (e.g. a model's read-only expression).
// `compile` turns a fragment into text + values for `tx.unsafe(text, values)`, which binds the
// values as parameters. No user input can reach the text part.

const identifierPattern = /^[a-z_][a-z0-9_]*$/;

export class SqlBuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SqlBuildError";
  }
}

export class Identifier {
  readonly parts: readonly string[];
  constructor(parts: readonly string[]) {
    if (parts.length === 0 || parts.some((p) => !identifierPattern.test(p))) {
      throw new SqlBuildError(`invalid identifier: ${parts.join(".")}`);
    }
    this.parts = parts;
  }
}

export class TrustedSql {
  constructor(readonly text: string) {}
}

export type ParamValue = string | number | boolean | null;

export class Fragment {
  constructor(
    readonly strings: readonly string[],
    readonly values: readonly unknown[],
  ) {}
}

/** Tagged template: `sql\`${ident("t", "name")} ilike ${pattern}\``. */
export function sql(strings: TemplateStringsArray, ...values: unknown[]): Fragment {
  return new Fragment([...strings], values);
}

/** An identifier, possibly qualified: ident("app", "core_profiles") or ident("app.core_profiles"). */
export function ident(...names: string[]): Identifier {
  return new Identifier(names.flatMap((name) => name.split(".")));
}

/** SQL text written in code (never built from input). */
export function trusted(text: string): TrustedSql {
  return new TrustedSql(text);
}

export const empty = sql``;

/** Joins fragments with a separator (`" and "`, `", "`); an empty list gives `fallback`. */
export function join(
  fragments: readonly Fragment[],
  separator: string,
  fallback: Fragment = empty,
): Fragment {
  if (fragments.length === 0) return fallback;
  const strings = ["", ...fragments.slice(1).map(() => separator), ""];
  return new Fragment(strings, fragments);
}

function param(value: unknown): ParamValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new SqlBuildError("non-finite number parameter");
    return value;
  }
  if (value instanceof Date) return value.toISOString();
  // Arrays and objects go in as JSON text and are unpacked in SQL ($n::text::jsonb).
  throw new SqlBuildError("parameters are scalars; send lists as JSON");
}

export interface CompiledSql {
  readonly text: string;
  /**
   * The parameters, scalars only. The driver serialises each by the type Postgres infers for
   * it, so queries cast through text where the JS type would not match (`$1::text::jsonb`).
   */
  readonly values: readonly ParamValue[];
}

export function compile(fragment: Fragment): CompiledSql {
  const values: ParamValue[] = [];
  const walk = (piece: Fragment): string => {
    let text = piece.strings[0] ?? "";
    piece.values.forEach((value, index) => {
      if (value instanceof Fragment) text += walk(value);
      else if (value instanceof Identifier) text += value.parts.map((p) => `"${p}"`).join(".");
      else if (value instanceof TrustedSql) text += value.text;
      else {
        values.push(param(value));
        text += `$${values.length}`;
      }
      text += piece.strings[index + 1] ?? "";
    });
    return text;
  };
  return { text: walk(fragment), values };
}

/** Escapes LIKE wildcards so a search for "50%" finds the text "50%". */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`);
}
