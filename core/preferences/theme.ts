// Colour theme (docs/design.md 6.6): light, dark or system (default). Stored in the httpOnly
// cookie `woodoo_theme`, read by the root layout, rendered as <html data-theme>; "system" is
// resolved by CSS (prefers-color-scheme), so there is no inline script and no flash.
export const themes = ["light", "dark", "system"] as const;
export type Theme = (typeof themes)[number];

export const THEME_COOKIE = "woodoo_theme";
export const defaultTheme: Theme = "system";

export function isTheme(value: unknown): value is Theme {
  return typeof value === "string" && (themes as readonly string[]).includes(value);
}

export function parseTheme(value: unknown): Theme {
  return isTheme(value) ? value : defaultTheme;
}
