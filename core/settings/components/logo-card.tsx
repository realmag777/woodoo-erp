"use client";

// The company logo in Settings (DIRECTRICES 14.5, docs/design.md 11.8, 13.4): the current logo
// (served by /api/settings/logo to signed-in people only), and an upload form. The server checks
// the file by its content; its refusal stays in the card (an alert), a success shows a toast
// with "Undo" that opens the undo preview (the previous logo comes back).
import { ImageIcon, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { FormAlert } from "@/core/auth/components/form-alert";
import { Button } from "@/core/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/core/ui/card";
import { Input } from "@/core/ui/input";
import { Label } from "@/core/ui/label";
import type { ApplyUndoAction, PreviewUndoAction } from "@/core/views/record/undo-dialog";

import type { SettingsSaveState } from "../view-types";

import { useUndoToast } from "./use-undo-toast";

const initialState: SettingsSaveState = { status: "idle" };

export type LogoUploadAction = (
  previous: SettingsSaveState,
  formData: FormData,
) => Promise<SettingsSaveState>;

export function LogoCard({
  version,
  upload,
  previewUndo,
  applyUndo,
}: {
  /** Changes with every new logo; null without a logo. */
  version: string | null;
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
        <form ref={formRef} action={action} className="flex min-w-0 flex-1 flex-col gap-3">
          {state.status === "error" && state.message ? (
            <FormAlert variant="danger" focusKey={state}>
              {state.message}
            </FormAlert>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="company-logo">{t("file")}</Label>
            <Input
              id="company-logo"
              name="logo"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              aria-describedby="company-logo-help"
              className="h-auto py-1.5 file:me-3 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground"
            />
            <p id="company-logo-help" className="text-xs text-muted-foreground">
              {t("help")}
            </p>
          </div>
          <Button
            type="submit"
            disabled={pending}
            focusableWhenDisabled
            aria-busy={pending}
            className="self-start"
          >
            {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
            {t("upload")}
          </Button>
        </form>
      </div>
      {dialog}
    </Card>
  );
}
