// What a new record's form starts with (a field's `initial` in its model definition; user testing
// P, C07, J14): a preset the person can change, validated by the server like any input.
import type { ResolvedField } from "@/core/fields/types";

/** A relation option as the form offers it (id and title). */
interface Offered {
  readonly value: string;
}

/**
 * A field's `initial` on a new record's form: a yes/no, an option, the first option offered,
 * the signed-in person (`$me`, when offered) or an option source's default (`$default`).
 */
export function initialValue(
  field: ResolvedField,
  offered: readonly Offered[],
  userId: string,
): unknown {
  const initial = field.initial;
  if (field.type === "boolean") return typeof initial === "boolean" ? initial : undefined;
  if (field.type === "relation") {
    if (initial === "$first") return offered[0]?.value;
    if (initial === "$me") return offered.some((o) => o.value === userId) ? userId : undefined;
    return undefined;
  }
  if (field.type !== "choice") return undefined;
  if (initial === "$first") return field.options[0]?.value;
  if (initial === "$default") return field.options.find((option) => option.isDefault)?.value;
  return field.options.some((option) => option.value === initial) ? initial : undefined;
}
