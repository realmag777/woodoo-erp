"use client";

// The company logo in Settings (DIRECTRICES 14.5, docs/design.md 11.8, 13.4): the current logo
// (served by /api/settings/logo to signed-in people only), and an upload form. A picture too
// heavy or too large is made smaller in the browser first (use-image-submit). The server checks
// the file by its content; its refusal stays in the card (an alert), a success shows a toast
// with "Undo" that opens the undo preview (the previous logo comes back). The browser's own file
// input shows its text in the browser's language, so it stays hidden: a translated button opens
// it, and the chosen file's name (or "no file chosen") is shown and announced next to it.
import { ImageIcon, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { FormAlert } from "@/core/auth/components/form-alert";
import { Button } from "@/core/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/core/ui/card";
import { Label } from "@/core/ui/label";
import type { ApplyUndoAction, PreviewUndoAction } from "@/core/views/record/undo-dialog";
import { useImageSubmit } from "@/core/views/record/use-image-submit";

import type { SettingsSaveState } from "../view-types";

import { useUndoToast } from "./use-undo-toast";

const initialState: SettingsSaveState = { status: "idle" };

// A logo is shown small (documents, the card): 1000 px is plenty.
const LOGO_MAX_SIDE = 1000;

export type LogoUploadAction = (
  previous: SettingsSaveState,
  formData: FormData,
) => Promise<SettingsSaveState>;

export function LogoCard({
  version,
  maxBytes,
  maxLabel,
  upload,
  previewUndo,
  applyUndo,
}: {
  /** Changes with every new logo; null without a logo. */
  version: string | null;
  /** The stored logo's size limit (the server's). */
  maxBytes: number;
  /** The same limit in KB, formatted for the messages. */
  maxLabel: string;
  upload: LogoUploadAction;
  previewUndo: PreviewUndoAction;
  applyUndo: ApplyUndoAction;
}) {
  const t = useTranslations("settings.company.logo");
  const router = useRouter();
  const [state, action, pending] = React.useActionState(upload, initialState);
  const { offer, dialog } = useUndoToast(previewUndo, applyUndo);
  const announced = React.useRef<number | undefined>(undefined);
  const formRef = React.useRef<HTMLFormElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  // The chosen file's name; a successful upload resets the form, and with it the name.
  const [fileName, setFileName] = React.useState<string | null>(null);
  const submit = useImageSubmit("logo", { maxBytes, maxSide: LOGO_MAX_SIDE }, action);
  const busy = pending || submit.preparing;
  const message = submit.refusal
    ? t(`refused.${submit.refusal.reason}`, { max: maxLabel })
    : state.status === "error"
      ? state.message
      : undefined;

  React.useEffect(() => {
    if (!state.savedAt || announced.current === state.savedAt) return;
    announced.current = state.savedAt;
    if (state.status !== "saved" || !state.operationId) return;
    formRef.current?.reset();
    offer(t("saved"), state.operationId);
    router.refresh();
  }, [state, router, t, offer]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted">
          {version ? (
            // eslint-disable-next-line @next/next/no-img-element -- our own route, with the session cookie
            <img
              src={`/api/settings/logo?v=${version}`}
              alt={t("alt")}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <span className="flex flex-col items-center gap-1 px-2 text-center text-xs text-muted-foreground">
              <ImageIcon aria-hidden="true" className="size-6" />
              {t("none")}
            </span>
          )}
        </div>
        <form
          ref={formRef}
          onSubmit={submit.onSubmit}
          onReset={() => setFileName(null)}
          className="flex min-w-0 flex-1 flex-col gap-3"
        >
          {message ? (
            <FormAlert variant="danger" focusKey={submit.refusal ?? state}>
              {message}
            </FormAlert>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <Label id="company-logo-label" htmlFor="company-logo">
              {t("file")}
            </Label>
            <input
              ref={inputRef}
              id="company-logo"
              name="logo"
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
                aria-describedby="company-logo-label company-logo-name company-logo-help"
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
                id="company-logo-name"
                aria-live="polite"
                className="min-w-0 truncate text-sm text-muted-foreground"
              >
                {fileName ?? t("noFile")}
              </span>
            </div>
            <p id="company-logo-help" className="text-xs text-muted-foreground">
              {t("help", { max: maxLabel })}
            </p>
          </div>
        </form>
      </div>
      {dialog}
    </Card>
  );
}
