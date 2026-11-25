"use server";

// Server actions of the Settings pages (DIRECTRICES 1.9, 2.4, 14.3, 14.5): each authenticates
// (requireUser), refuses cross-origin requests, then runs the core logic as the signed-in
// person; the services, the record service and RLS check every right again. Company data and the
// default language use the generic form action (record-actions.ts) with a partial form.
import { headers } from "next/headers";

import { isSameOrigin } from "@/core/auth/request";
import { requireUser } from "@/core/auth/session";
import {
  saveInvoiceSeriesForView,
  saveTaxRatesForView,
  uploadLogoForView,
} from "@/core/settings/view";
import type { SettingsSaveState } from "@/core/settings/view-types";
import { viewContext } from "@/core/views/format";
import { saveOwnRecordFromForm } from "@/core/views/record-actions";
import type { SaveFormState } from "@/core/views/save-state";

import { getEngine } from "./engine";

async function sameOrigin(): Promise<boolean> {
  return isSameOrigin(await headers());
}

/** My profile: the signed-in person's own name and language (any role). */
export async function saveOwnProfileAction(
  _previous: SaveFormState,
  formData: FormData,
): Promise<SaveFormState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await sameOrigin()))
    return { status: "error", formError: context.t("views.errors.generic") };
  return saveOwnRecordFromForm(await getEngine(), actor, formData, context);
}

export async function saveTaxRatesAction(rates: unknown): Promise<SettingsSaveState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await sameOrigin())) return { status: "error", message: context.t("views.errors.generic") };
  return saveTaxRatesForView(await getEngine(), actor, rates, context);
}

/** `loaded`: the counters the page showed, so a stale page reloads instead of failing. */
export async function saveInvoiceSeriesAction(
  series: unknown,
  loaded: unknown,
): Promise<SettingsSaveState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await sameOrigin())) return { status: "error", message: context.t("views.errors.generic") };
  return saveInvoiceSeriesForView(await getEngine(), actor, series, context, loaded);
}

export async function uploadLogoAction(
  _previous: SettingsSaveState,
  formData: FormData,
): Promise<SettingsSaveState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await sameOrigin())) return { status: "error", message: context.t("views.errors.generic") };
  return uploadLogoForView(await getEngine(), actor, formData, context);
}
