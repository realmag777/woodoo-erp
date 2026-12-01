// Server-side formatting context for the generic views: labels in the active language and
// Intl formatters (DIRECTRICES 4.1, 4.4). Custom field labels (text per language) fall back to
// the default language (11.4).
import "server-only";

import { getLocale, getTranslations } from "next-intl/server";

import type { ClientField } from "../fields/client";
import type { FormatContext } from "../fields/registry";
import type { LabelSource, ResolvedField } from "../fields/types";
import { defaultLocale, defaultTimeZone, type Locale } from "../i18n/config";
import { createFormatters } from "../i18n/format";

export type Translate = (key: string, params?: Record<string, string | number>) => string;

export interface ViewContext extends FormatContext {
  readonly locale: Locale;
  readonly timeZone: string;
  readonly t: Translate;
}

/** Text of a label in `locale`: an i18n key through `t`, or per-language text with fallback. */
export function labelText(label: LabelSource, locale: string, t: Translate): string {
  if (typeof label === "string") return t(label);
  return label[locale] ?? label[defaultLocale] ?? Object.values(label)[0] ?? "";
}

export function createViewContext(locale: Locale, t: Translate): ViewContext {
  const label = (source: LabelSource) => labelText(source, locale, t);
  return {
    locale,
    timeZone: defaultTimeZone,
    t,
    formatters: createFormatters(locale),
    label,
    yes: t("views.yes"),
    no: t("views.no"),
  };
}

/** The view context of the current request (next-intl locale and messages). */
export async function viewContext(): Promise<ViewContext> {
  const [locale, translate] = await Promise.all([getLocale(), getTranslations()]);
  // Keys come from model definitions and error objects, so they are not literal types; every
  // key is checked to exist in messages/*.json by tests.
  const t: Translate = (key, params) => translate(key as never, params as never);
  return createViewContext(locale, t);
}

/** A field for a browser form: labels translated, plain data only. */
export function toClientField(
  field: ResolvedField,
  context: Pick<ViewContext, "label">,
  relationOptions?: readonly { value: string; label: string; group?: string }[],
  relationMore = false,
): ClientField {
  const base = {
    ...field,
    label: context.label(field.label),
    required: field.required ?? false,
    ...(field.help ? { help: context.label(field.help) } : {}),
    ...(relationOptions ? { relationOptions } : {}),
    ...(relationMore ? { relationMore } : {}),
  } as Record<string, unknown>;
  if (field.type === "choice" || field.type === "multichoice") {
    base.options = field.options.map((option) => ({
      value: option.value,
      label: context.label(option.label),
    }));
  }
  // Server-only parts stay on the server.
  delete base.storage;
  delete base.expression;
  delete base.visibleTo;
  return base as unknown as ClientField;
}
