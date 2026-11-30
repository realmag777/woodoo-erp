// What the record page's image card asks of the server (core/storage/record-images.ts): upload a
// new image for one image column of a record. It takes the engine and the
// signed-in actor; the app wraps them in server actions after authentication and the same-origin
// check. Results are localized text, never SQL or stack traces (DIRECTRICES 2.5, 14.5).
import "server-only";

import { z } from "zod";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import { toMegabytes } from "../storage/prepare-image";
import { uploadRecordImage } from "../storage/record-images";

import type { ViewContext } from "./format";
import { errorText, formVersion } from "./record-actions";

/** The card's state after an upload. */
export interface ImageSaveState {
  readonly status: "idle" | "saved" | "error";
  readonly message?: string;
  /** The operation that changed the image (the "Undo" of the toast). */
  readonly operationId?: string | null;
  /** Changes on every completed save, so the card reacts to each one. */
  readonly savedAt?: number;
}

const targetSchema = z.strictObject({
  subject: z.string().max(64),
  id: z.uuid(),
  column: z.string().regex(/^[a-z_][a-z0-9_]{0,62}$/),
});

function targetOf(formData: FormData) {
  return targetSchema.safeParse({
    subject: formData.get("__subject"),
    id: formData.get("__id"),
    column: formData.get("__column"),
  });
}

/** Uploads the image of form field `image` for the record and column the form names. */
export async function uploadRecordImageForView(
  engine: Engine,
  actor: Actor,
  formData: FormData,
  context: ViewContext,
): Promise<ImageSaveState> {
  const target = targetOf(formData);
  if (!target.success) return { status: "error", message: context.t("views.errors.generic") };
  try {
    const result = await uploadRecordImage(
      engine,
      actor,
      target.data,
      formData.get("image"),
      formVersion(formData),
    );
    if (result.status === "refused") {
      return {
        status: "error",
        message: context.t(`views.images.refused.${result.reason}`, {
          max: context.formatters.number(toMegabytes(result.maxBytes)),
        }),
      };
    }
    return { status: "saved", operationId: result.operationId, savedAt: Date.now() };
  } catch (error) {
    return { status: "error", message: errorText(error, context) };
  }
}
