// Option sources of choice fields (core/fields/types.ts `optionsFrom`): lists of options that live
// in the data, loaded in the caller's transaction (as the actor, under RLS) — for the schema of a
// request (forms, filters, labels) and for the validation of a write (the model adapter's
// `prepare`). The database keeps the same rule with its own guard (e.g. a product's tax rate must
// be one of the company's).
import type { Tx } from "../db";

import type { ChoiceOption, OptionSource, ResolvedField } from "./types";

/** The options of `source`, read in `tx`. */
export async function loadOptionSource(tx: Tx, source: OptionSource): Promise<ChoiceOption[]> {
  switch (source) {
    case "core.tax_rates": {
      // The company's tax rates (Settings, 9.1): every signed-in actor reads them.
      const [row] = await tx<
        { rates: { id: string; label: Record<string, string>; default?: boolean }[] | null }[]
      >`
        select tax_rates as rates from app.core_settings where singleton
      `;
      return (row?.rates ?? []).map((rate) => ({
        value: rate.id,
        label: rate.label,
        ...(rate.default ? { isDefault: true } : {}),
      }));
    }
  }
}

/** Whether a field takes its options from a source. */
export function hasOptionSource(
  field: ResolvedField,
): field is ResolvedField & { type: "choice" | "multichoice"; optionsFrom: OptionSource } {
  return (field.type === "choice" || field.type === "multichoice") && !!field.optionsFrom;
}

/** `fields` with the options of their sources filled in (each source loaded once). */
export async function withSourcedOptions(
  fields: readonly ResolvedField[],
  load: (source: OptionSource) => Promise<readonly ChoiceOption[]>,
): Promise<ResolvedField[]> {
  const sources = [...new Set(fields.filter(hasOptionSource).map((field) => field.optionsFrom))];
  if (sources.length === 0) return [...fields];
  const loaded = new Map(
    await Promise.all(sources.map(async (source) => [source, await load(source)] as const)),
  );
  return fields.map((field) =>
    hasOptionSource(field)
      ? ({ ...field, options: loaded.get(field.optionsFrom) ?? [] } as ResolvedField)
      : field,
  );
}
