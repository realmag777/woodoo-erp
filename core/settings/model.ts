// The core model `core.settings` (app.core_settings, one row): company data, address, currency
// and the language of first visits as fields; tax rates, invoice series and the logo as data
// columns validated by core/settings/rules.ts. Every signed-in person reads it (the company
// name and currency are needed everywhere); writing needs the `settings` capability and write
// on the model — the admin by default — and never comes from an access key (DIRECTRICES 2.6).
// The Settings pages write it through the record service: one operation per save, undoable.
import { ISO_COUNTRIES, ISO_CURRENCIES, displayName } from "../i18n/regions";
import { locales } from "../i18n/config";
import { defineModel } from "../models/define";
import type { DataColumnCheck } from "../models/types";

import { checkInvoiceSeries, checkTaxRates, formatInvoiceNumber } from "./rules";

const k = (key: string) => `models.core_settings.${key}`;

export const SETTINGS_SUBJECT = "core.settings";

/** Object names of the private bucket `company` that the logo upload creates. */
export const LOGO_PATH_PATTERN =
  /^logos\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpg|webp)$/;

function parseLogoPath(value: unknown): DataColumnCheck {
  if (value === null) return { ok: true, value: null };
  if (typeof value === "string" && LOGO_PATH_PATTERN.test(value)) return { ok: true, value };
  return { ok: false, issues: [{ field: "logo_path", messageKey: "validation.invalid" }] };
}

const options = (codes: readonly string[], type: "region" | "currency") =>
  codes.map((code) => ({
    value: code,
    label: Object.fromEntries(
      locales.map((locale) => [locale, `${displayName(locale, type, code)} (${code})`]),
    ),
  }));

export const settingsModel = defineModel({
  subject: SETTINGS_SUBJECT,
  table: "app.core_settings",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "settings",
  fields: {
    company_name: {
      type: "text",
      label: k("fields.company_name"),
      required: true,
      max: 120,
    },
    legal_name: { type: "text", label: k("fields.legal_name"), max: 200 },
    tax_id: {
      type: "text",
      label: k("fields.tax_id"),
      help: k("help.tax_id"),
      format: "es_tax_id",
      max: 20,
    },
    street: { type: "text", label: k("fields.street"), max: 200 },
    postal_code: { type: "text", label: k("fields.postal_code"), max: 10 },
    city: { type: "text", label: k("fields.city"), max: 100 },
    province: { type: "text", label: k("fields.province"), max: 100 },
    country: {
      type: "choice",
      label: k("fields.country"),
      required: true,
      options: options(ISO_COUNTRIES, "region"),
    },
    // How customers reach the company: printed on every business document (round 1).
    phone: { type: "phone", label: k("fields.phone"), max: 40 },
    email: { type: "email", label: k("fields.email"), max: 254 },
    website: { type: "text", label: k("fields.website"), max: 200 },
    currency: {
      type: "choice",
      label: k("fields.currency"),
      help: k("help.currency"),
      required: true,
      options: options(ISO_CURRENCIES, "currency"),
    },
    default_language: {
      type: "choice",
      label: k("fields.default_language"),
      help: k("help.default_language"),
      required: true,
      options: locales.map((locale) => ({ value: locale, label: k(`locales.${locale}`) })),
    },
    updated_at: { type: "datetime", label: k("fields.updated_at"), readOnly: true },
  },
  list: {
    columns: ["company_name", "tax_id", "city", "currency"],
    defaultSort: { field: "company_name", direction: "asc" },
  },
  form: {
    sections: [
      {
        title: k("sections.company"),
        rows: [["company_name"], ["legal_name", "tax_id"]],
      },
      {
        title: k("sections.address"),
        rows: [["street"], ["postal_code", "city"], ["province", "country"]],
      },
      {
        title: k("sections.contact"),
        description: k("sections.contactHelp"),
        rows: [["phone", "email"], ["website"]],
      },
      { title: k("sections.money"), rows: [["currency"]] },
      { title: k("sections.languages"), rows: [["default_language"]] },
    ],
  },
  search: ["company_name", "legal_name", "tax_id"],
  filters: ["country", "currency"],
  titleField: "company_name",
  softDelete: false,
  operations: { create: false, delete: false },
  permissions: { manager: "read", sales: "read", warehouse: "read", readonly: "read" },
  keyAccess: false,
  dataColumns: {
    tax_rates: {
      label: k("data.tax_rates"),
      json: true,
      parse: checkTaxRates,
      describe: (value, context) => {
        const check = checkTaxRates(value);
        if (!check.ok) return "";
        return check.value
          .map(
            (rate) =>
              `${context.label(rate.label)} ${context.formatters.percent(rate.rate_bp / 10_000, 2)}`,
          )
          .join(", ");
      },
    },
    invoice_series: {
      label: k("data.invoice_series"),
      json: true,
      // The shape only: the counters live with invoicing (app.invoicing_series_counters).
      parse: (value) => checkInvoiceSeries(value),
      describe: (value, context) => {
        const check = checkInvoiceSeries(value);
        if (!check.ok) return "";
        const year = new Date().getUTCFullYear();
        return check.value
          .map(
            (series) =>
              `${series.code} ${formatInvoiceNumber(series, year, 1)}${
                series.active ? "" : ` (${context.label(k("data.inactive"))})`
              }`,
          )
          .join(", ");
      },
    },
    logo_path: {
      label: k("data.logo_path"),
      json: false,
      parse: parseLogoPath,
      describe: (value, context) =>
        typeof value === "string" ? context.label(k("data.logoSet")) : "",
    },
  },
});
