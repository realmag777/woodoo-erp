// Language names for language switches (docs/design.md 10): each language named in its own
// language, never translated, and capitalised as a menu item ("Español", "English"; Intl gives
// "español").

/** A language's own name, starting with a capital letter. */
export function ownLanguageName(locale: string): string {
  const name = new Intl.DisplayNames([locale], { type: "language" }).of(locale) ?? locale;
  return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
}
