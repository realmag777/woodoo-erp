"use server";

// Server actions of the bulk editor (core/views/bulk/service.ts; DIRECTRICES 1.9, 2.4, 13, 14.3):
// each authenticates (requireUser), refuses cross-origin requests, then runs the core logic as the
// signed-in person; the change-set engine and RLS check every right again.
import { headers } from "next/headers";

import { isSameOrigin } from "@/core/auth/request";
import { requireUser } from "@/core/auth/session";
import { applyBulkForView, gridRowsForView, previewBulkForView } from "@/core/views/bulk/service";
import type { BulkApplyView, BulkPreviewView, GridPage } from "@/core/views/bulk/types";
import { viewContext } from "@/core/views/format";

import { getEngine } from "./engine";

async function sameOrigin(): Promise<boolean> {
  return isSameOrigin(await headers());
}

export async function gridRowsAction(input: {
  subject: string;
  query: string;
  offset: number;
}): Promise<GridPage | null> {
  const { actor } = await requireUser();
  if (!(await sameOrigin())) return null;
  return gridRowsForView(await getEngine(), actor, input);
}

export async function previewBulkAction(input: unknown): Promise<BulkPreviewView> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await sameOrigin())) {
    return {
      status: "error",
      message: context.t("views.errors.generic"),
      count: 0,
      changes: 0,
      records: [],
      excluded: [],
      changedSinceLoaded: 0,
    };
  }
  return previewBulkForView(await getEngine(), actor, input, context);
}

export async function applyBulkAction(input: {
  subject: string;
  token: string;
  count: number;
}): Promise<BulkApplyView> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await sameOrigin())) {
    return {
      status: "error",
      message: context.t("views.errors.generic"),
      applied: 0,
      batches: 0,
      failed: [],
      notAttempted: 0,
    };
  }
  return applyBulkForView(await getEngine(), actor, input, context);
}
