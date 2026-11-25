// Server logic of the Settings pages (DIRECTRICES 2.4, 2.5, 4.1): the saves of tax rates,
// invoice series and the logo as localized results for the browser. The app wraps them in server
// actions after authentication and the same-origin check; the services, the record service and
// RLS check every right again.
import "server-only";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import { logger } from "../logger";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";
import type { SaveResult } from "../records/service";
import { errorText } from "../views/record-actions";
import type { ViewContext } from "../views/format";

import { LOGO_MAX_BYTES, uploadLogo } from "./logo";
import { SERIES_RELOADED_KEY, saveInvoiceSeries, saveTaxRates } from "./service";
import type { SettingsSaveState } from "./view-types";

const log = logger.child({ area: "settings" });

function localizedIssues(
  error: RecordError,
  context: ViewContext,
): Record<string, readonly string[]> {
  const issues: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const params = Object.fromEntries(
      Object.entries(issue.params ?? {}).map(([name, value]) => [
        name,
        typeof value === "number" ? context.formatters.number(value) : String(value),
      ]),
    );
    (issues[issue.field] ??= []).push(context.t(issue.messageKey, params));
  }
  return issues;
}

function refused(error: unknown, context: ViewContext): SettingsSaveState {
  if (
    error instanceof RecordError &&
    error.issues.some((issue) => issue.messageKey === SERIES_RELOADED_KEY)
  ) {
    return { status: "error", message: context.t(SERIES_RELOADED_KEY), reload: true };
  }
  if (error instanceof RecordError && error.code === "invalid" && error.issues.length > 0) {
    return {
      status: "error",
      message: context.t("errors.records.invalid"),
      issues: localizedIssues(error, context),
    };
  }
  if (!(error instanceof PermissionError || error instanceof RecordError)) {
    log.error("settings save failed", { error });
  }
  return { status: "error", message: errorText(error, context) };
}

function saved(result: SaveResult | { operationId: string | null }): SettingsSaveState {
  return {
    status: result.operationId ? "saved" : "unchanged",
    operationId: result.operationId,
    savedAt: Date.now(),
  };
}

export async function saveTaxRatesForView(
  engine: Engine,
  actor: Actor,
  rates: unknown,
  context: ViewContext,
): Promise<SettingsSaveState> {
  try {
    return saved(await saveTaxRates(engine, actor, rates));
  } catch (error) {
    return refused(error, context);
  }
}

export async function saveInvoiceSeriesForView(
  engine: Engine,
  actor: Actor,
  series: unknown,
  context: ViewContext,
  loaded?: unknown,
): Promise<SettingsSaveState> {
  try {
    return saved(await saveInvoiceSeries(engine, actor, series, loaded));
  } catch (error) {
    return refused(error, context);
  }
}

/** Uploads the logo from form data (field `logo`). */
export async function uploadLogoForView(
  engine: Engine,
  actor: Actor,
  formData: FormData,
  context: ViewContext,
): Promise<SettingsSaveState> {
  try {
    const result = await uploadLogo(engine, actor, formData.get("logo"));
    if (result.status === "refused") {
      return {
        status: "error",
        message: context.t(`settings.company.logo.refused.${result.reason}`, {
          max: context.formatters.number(LOGO_MAX_BYTES / 1024),
        }),
      };
    }
    return saved(result);
  } catch (error) {
    return refused(error, context);
  }
}
