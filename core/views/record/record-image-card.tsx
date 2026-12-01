"use client";

// The image of a record on its page (an image data column, core/storage/record-images.ts;
// DIRECTRICES 14.5, docs/design.md 13.4): the current image (served by /api/images to people who
// may read the record), and — with write — an upload form (a new image replaces the current one;
// there is no "remove", like the company logo). A photo too heavy or too large is made smaller in
// the browser first (use-image-submit). The server checks the file by its content; its refusal
// stays in the card (an alert), a success shows a toast with "Undo" that opens the undo preview
// (the previous image comes back). The browser's own file input shows its text in the browser's
// language, so it stays hidden: a translated button opens it, and the chosen file's name (or "no
// file chosen") is shown and announced next to it.
import { ImageIcon, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { FormAlert } from "@/core/auth/components/form-alert";
import { useUndoToast } from "@/core/settings/components/use-undo-toast";
import { Button } from "@/core/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/core/ui/card";
import { Label } from "@/core/ui/label";

import { DEFAULT_MAX_SIDE } from "@/core/storage/prepare-image";

import type { ImageSaveState } from "../record-images";

import type { ApplyUndoAction, PreviewUndoAction } from "./undo-dialog";
import { useImageSubmit } from "./use-image-submit";

export type ImageAction = (previous: ImageSaveState, formData: FormData) => Promise<ImageSaveState>;

const initialState: ImageSaveState = { status: "idle" };

export interface RecordImageCardProps {
  readonly subject: string;
  readonly recordId: string;
  readonly column: string;
  /** The column's name (translated). */
  readonly label: string;
  /** The record's title, for the image's text alternative. */
  readonly title: string;
  /** The current image's address, or null. */
  readonly src: string | null;
  /** The stored image's size limit (the server's). */
  readonly maxBytes: number;
  /** The same limit in MB, formatted for the messages. */
  readonly maxLabel: string;
  readonly canEdit: boolean;
  /** The record's version as shown (stale-write check). */
  readonly version: string;
  readonly upload: ImageAction;
  readonly previewUndo: PreviewUndoAction;
  readonly applyUndo: ApplyUndoAction;
}

export function RecordImageCard(props: RecordImageCardProps) {
  const { subject, recordId, column } = props;
  const t = useTranslations("views.images");
  const router = useRouter();
  const [state, upload, uploading] = React.useActionState(props.upload, initialState);
  const { offer, dialog } = useUndoToast(props.previewUndo, props.applyUndo);
  const announced = React.useRef<number | undefined>(undefined);
  const formRef = React.useRef<HTMLFormElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = React.useState<string | null>(null);
  const id = `image-${column}`;
  const limits = { maxBytes: props.maxBytes, maxSide: DEFAULT_MAX_SIDE };
  const submit = useImageSubmit("image", limits, upload);
  const busy = uploading || submit.preparing;
  const message = submit.refusal
    ? t(`refused.${submit.refusal.reason}`, { max: props.maxLabel })
    : state.status === "error"
      ? state.message
      : undefined;

  React.useEffect(() => {
    if (!state.savedAt || announced.current === state.savedAt) return;
    announced.current = state.savedAt;
    if (state.status !== "saved") return;
    formRef.current?.reset();
    if (state.operationId) offer(t("saved"), state.operationId);
    router.refresh();
  }, [state, router, t, offer]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{props.label}</CardTitle>
        {props.canEdit ? (
          <CardDescription>{t("help", { max: props.maxLabel })}</CardDescription>
        ) : null}
      </CardHeader>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted">
          {props.src ? (
            // eslint-disable-next-line @next/next/no-img-element -- our own route, with the session cookie
            <img
              src={props.src}
              alt={t("alt", { title: props.title })}
              width={96}
              height={96}
              className="max-h-full max-w-full object-contain"
              data-testid="record-image"
            />
          ) : (
            <span className="flex flex-col items-center gap-1 px-2 text-center text-xs text-muted-foreground">
              <ImageIcon aria-hidden="true" className="size-6" />
              {t("none")}
            </span>
          )}
        </div>
        {props.canEdit ? (
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            {message ? (
              <FormAlert variant="danger" focusKey={submit.refusal ?? state}>
                {message}
              </FormAlert>
            ) : null}
            <form
              ref={formRef}
              onSubmit={submit.onSubmit}
              onReset={() => setFileName(null)}
              className="flex min-w-0 flex-col gap-3"
            >
              <input type="hidden" name="__subject" value={subject} />
              <input type="hidden" name="__id" value={recordId} />
              <input type="hidden" name="__column" value={column} />
              <input type="hidden" name="__version" value={props.version} />
              <div className="flex flex-col gap-1.5">
                <Label id={`${id}-label`} htmlFor={id}>
                  {t("file")}
                </Label>
                <input
                  ref={inputRef}
                  id={id}
                  name="image"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  tabIndex={-1}
                  className="sr-only"
                  onChange={(event) => {
                    // Uploaded as soon as it is chosen: no second button to forget (P03).
                    const file = event.currentTarget.files?.[0];
                    setFileName(file?.name ?? null);
                    if (file) formRef.current?.requestSubmit();
                  }}
                />
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    focusableWhenDisabled
                    aria-busy={busy}
                    aria-describedby={`${id}-label ${id}-name`}
                    onClick={() => inputRef.current?.click()}
                  >
                    {busy ? (
                      <Loader2 aria-hidden="true" className="animate-spin" />
                    ) : (
                      <ImageIcon aria-hidden="true" />
                    )}
                    {busy ? t("uploading") : t("choose")}
                  </Button>
                  <span
                    id={`${id}-name`}
                    aria-live="polite"
                    className="min-w-0 truncate text-sm text-muted-foreground"
                  >
                    {fileName ?? t("noFile")}
                  </span>
                </div>
              </div>
            </form>
          </div>
        ) : null}
      </div>
      {dialog}
    </Card>
  );
}
