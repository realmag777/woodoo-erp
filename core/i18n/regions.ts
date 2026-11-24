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
