// Money filters of MCP and REST (round 2, L03): integer cents, the unit of every answer.
import type { ModelSchema } from "../models/resolver";

import { ToolRefusal } from "./refusal";

/**
 * Money filters come in integer cents, the unit of every MCP and REST answer, and go to the list
 * in currency units, as the web list's address gives them. Anything else in a money filter is
 * refused, naming the field.
 */
export function centsFilters<F extends { field: string; values: readonly string[] }>(
  schema: ModelSchema,
  filters: readonly F[],
): F[] {
  return filters.map((filter) => {
    if (schema.field(filter.field)?.type !== "money") return filter;
    const values = filter.values.map((value) => {
      const text = value.trim();
      if (!/^[+-]?\d{1,15}$/.test(text)) {
        const message =
          `Filter "${filter.field}" takes money in integer cents ("16824" = 168.24 EUR), ` +
          `not "${value.slice(0, 40)}".`;
        throw new ToolRefusal("invalid_query", message, [{ field: filter.field, message }]);
      }
      return (Number(text) / 100).toFixed(2);
    });
    return { ...filter, values };
  });
}
