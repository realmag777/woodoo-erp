"use server";

// Server actions of the generic record form and undo dialog (DIRECTRICES 1.9, 2.4, 14.3). Each:
// authenticates (requireUser), refuses cross-origin requests, then runs the core logic as the
// signed-in person; permissions are checked again by the services and by RLS.
import { headers } from "next/headers";
import { z } from "zod";

import { isSameOrigin } from "@/core/auth/request";
import { requireUser } from "@/core/auth/session";
import { viewContext } from "@/core/views/format";
import {
  applyUndoForView,
  deleteRecordFromView,
  previewUndoForView,
  saveRecordFromForm,
} from "@/core/views/record-actions";
import { uploadRecordImageForView, type ImageSaveState } from "@/core/views/record-images";
import type {
  ApplyUndoState,
  DeleteState,
  SaveFormState,
  UndoPreviewView,
} from "@/core/views/save-state";

import { getEngine } from "./engine";

async function sameOrigin(): Promise<boolean> {
  return isSameOrigin(await headers());
}

export async function saveRecordAction(
  _previous: SaveFormState,
  formData: FormData,
): Promise<SaveFormState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await sameOrigin()))
    return { status: "error", formError: context.t("views.errors.generic") };
  return saveRecordFromForm(await getEngine(), actor, formData, context);
}

export async function uploadRecordImageAction(
  _previous: ImageSaveState,
  formData: FormData,
): Promise<ImageSaveState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await sameOrigin())) return { status: "error", message: context.t("views.errors.generic") };
  return uploadRecordImageForView(await getEngine(), actor, formData, context);
}

export async function deleteRecordAction(input: {
  subject: string;
  id: string;
}): Promise<DeleteState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await sameOrigin())) return { status: "error", message: context.t("views.errors.generic") };
  return deleteRecordFromView(await getEngine(), actor, input, context);
}

const relationSearchSchema = z.strictObject({
  subject: z.string().max(64),
  field: z.string().max(64),
  text: z.string().max(200),
});

/** A relation picker's search (C12): the field's options whose title contains the text. */
export async function searchRelationAction(
  input: unknown,
): Promise<{ value: string; label: string; group?: string }[]> {
  const { actor } = await requireUser();
  if (!(await sameOrigin())) return [];
  const parsed = relationSearchSchema.safeParse(input);
  if (!parsed.success) return [];
  try {
    const engine = await getEngine();
    const { subject, field, text } = parsed.data;
    return await engine.data.relationSearch(actor, subject, field, text);
  } catch {
    // No read on the model, an unknown field: nothing to offer.
    return [];
  }
}

export async function previewUndoAction(operationId: string): Promise<UndoPreviewView> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await sameOrigin()))
    return { status: "refused", message: context.t("views.errors.generic") };
  return previewUndoForView(await getEngine(), actor, operationId, context);
}

export async function applyUndoAction(input: {
  token: string;
  count: number;
}): Promise<ApplyUndoState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await sameOrigin())) return { status: "error", message: context.t("views.errors.generic") };
  return applyUndoForView(await getEngine(), actor, input, context);
}
