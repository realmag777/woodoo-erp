// List density (docs/design.md 8.3): comfortable (rows 40 px, text-sm, cell padding 12 px — the
// default for lists) or compact (rows 32 px, text-cell, cell padding 8 px). Stored per person in
// the httpOnly cookie `woodoo_density` and rendered by the server as `data-density` on <html>,
// so the first paint already has it (no flash, no inline script). Below 768 px lists are cards
// and ignore compact (CSS: the `compact:` variant is only used from `md:`).
export const DENSITY_COOKIE = "woodoo_density";

export const densities = ["comfortable", "compact"] as const;
export type Density = (typeof densities)[number];

export function isDensity(value: unknown): value is Density {
  return typeof value === "string" && (densities as readonly string[]).includes(value);
}

/** The density of a cookie value: comfortable unless it says compact. */
export function parseDensity(value: unknown): Density {
  return isDensity(value) ? value : "comfortable";
}

/** The other density (the toolbar toggle). */
export function otherDensity(density: Density): Density {
  return density === "compact" ? "comfortable" : "compact";
}
