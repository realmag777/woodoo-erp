// Language names for language switches (docs/design.md 10): each language named in its own
// language ("español", "English"), never translated.
import type { Locale } from "./config";

export function ownLanguageName(locale: Locale): string {
  return new Intl.DisplayNames([locale], { type: "language" }).of(locale) ?? locale;
}
