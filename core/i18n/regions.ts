// Countries and currencies offered in Settings, named in each language by Intl (DIRECTRICES 4.1,
// 4.4): no hand-written names to translate. Codes are ISO 3166-1 alpha-2 and ISO 4217; the
// currencies are those with two decimals, since money is stored in cents (3.2).
import { intlLocales, type Locale } from "./config";

/** The EU, its neighbours and the main trading partners of a small Spanish business. */
export const ISO_COUNTRIES = [
  "ES",
  "PT",
  "FR",
  "AD",
  "IT",
  "DE",
  "AT",
  "BE",
  "BG",
  "CY",
  "CZ",
  "DK",
  "EE",
  "FI",
  "GR",
  "HR",
  "HU",
  "IE",
  "LT",
  "LU",
  "LV",
  "MT",
  "NL",
  "PL",
  "RO",
  "SE",
  "SI",
  "SK",
  "CH",
  "GB",
  "NO",
  "UA",
  "MA",
  "US",
  "MX",
  "CA",
] as const;

export const ISO_CURRENCIES = [
  "EUR",
  "UAH",
  "USD",
  "GBP",
  "CHF",
  "PLN",
  "CZK",
  "DKK",
  "SEK",
  "NOK",
  "RON",
  "MAD",
  "MXN",
  "CAD",
] as const;

/** The name of a country or currency code in `locale` (the code itself if Intl has none). */
export function displayName(locale: Locale, type: "region" | "currency", code: string): string {
  return new Intl.DisplayNames([intlLocales[locale]], { type }).of(code) ?? code;
}

const countryCodes = new Set<string>(ISO_COUNTRIES);

/** A country as people read it: an ISO code ("ES") by its name in `locale`, any other text as is. */
export function countryName(value: string | null | undefined, locale: Locale): string {
  const text = value?.trim() ?? "";
  return countryCodes.has(text) ? displayName(locale, "region", text) : text;
}

/**
 * An address snapshotted on a document ("street\npostal city\nprovince, ES") on one line, its
 * parts joined with ", " and the country by its name: "…, Valencia, España" (the history of an
 * issued invoice, as its PDF reads).
 */
export function snapshotAddressText(text: string, locale: Locale): string {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const last = lines.at(-1);
  if (last === undefined) return "";
  const comma = last.lastIndexOf(", ");
  const tail =
    comma < 0
      ? countryName(last, locale)
      : `${last.slice(0, comma).trim()}, ${countryName(last.slice(comma + 2), locale)}`;
  return [...lines.slice(0, -1), tail].join(", ");
}
