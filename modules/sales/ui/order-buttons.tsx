"use client";

// The status actions of an order (docs/design.md 13.1, 13.2): "Mark as sent" applies at once;
// "Confirm" first shows the preview — what the order's lines do to each product's available stock,
// a warning where it goes below zero — and confirms with the preview's token and count; "Cancel"
// asks first (it releases the reserved stock). Each is one operation answered with a toast
// offering "Undo"; the page is then read again.
import { Ban, Check, Loader2, Send, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { useUndoToast } from "@/core/settings/components/use-undo-toast";
import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { toast } from "@/core/ui/toast";
import type { RecordSlotProps } from "@/core/views/module-page";

import { canTransition, type OrderStatus } from "../lib/status";

type ModuleT = (key: string, values?: Record<string, string | number>) => string;

interface Effect {
  readonly text: string;
  readonly negative: boolean;
}

interface ConfirmPreview {
  readonly token: string;
  readonly count: number;
  readonly changed: boolean;
  readonly effects: readonly Effect[];
}

function isEffect(value: unknown): value is Effect {
  return typeof value === "object" && value !== null && "text" in value && "negative" in value;
}

export interface OrderButtonsProps {
  readonly orderId: string;
  readonly number: string;
  readonly status: OrderStatus;
  readonly version: string;
  readonly lineCount: number;
  readonly actions: RecordSlotProps["actions"];
}

export function OrderButtons(props: OrderButtonsProps) {
  const t = useTranslations("sales.status" as never) as unknown as ModuleT;
  const tc = useTranslations("common");
  const router = useRouter();
  const { offer, dialog } = useUndoToast(props.actions.previewUndo, props.actions.applyUndo);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<ConfirmPreview | null>(null);
  const [cancelling, setCancelling] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const command = props.actions.command;
  if (!command) return null;

  const input = { orderId: props.orderId, expectedVersion: props.version };

  /** Runs a command; answers its error message, or null when it was done. */
  async function run(name: string, payload: unknown): Promise<string | null> {
    if (!command) return t("failed");
    setBusy(name);
    setError(null);
    try {
      const result = await command({ module: "sales", command: name, input: payload });
      if (result.status === "error") return result.message;
      if (result.operationId)
        offer(result.message ?? t("done"), result.operationId, result.undoable);
      router.refresh();
      return null;
    } catch {
      return t("failed");
    } finally {
      setBusy(null);
    }
  }

  // An error outside a dialog: a toast that stays until dismissed (docs/design.md 13.4).
  const toastError = (message: string) =>
    toast.add({ title: message, type: "error", priority: "high" });

  async function markSent() {
    const failed = await run("markSent", input);
    if (failed) toastError(failed);
  }

  async function openConfirm() {
    if (!command) return;
    setBusy("previewConfirm");
    setError(null);
    try {
      const result = await command({ module: "sales", command: "previewConfirm", input });
      if (result.status === "error") {
        toastError(result.message);
        return;
      }
      const data = result.data ?? {};
      const effects = Array.isArray(data.effects) ? data.effects.filter(isEffect) : [];
      if (typeof data.token !== "string" || typeof data.count !== "number") return;
      setPreview({ token: data.token, count: data.count, changed: data.changed === true, effects });
    } catch {
      toastError(t("failed"));
    } finally {
      setBusy(null);
    }
  }

  const can = (to: OrderStatus) => canTransition(props.status, to);
  // Draft and sent orders are quotations: their cancel says so (round 2, C11).
  const quotation = props.status === "draft" || props.status === "sent";
  const negatives = preview?.effects.filter((effect) => effect.negative).length ?? 0;

  return (
    <>
      {can("sent") ? (
        <Button
          type="button"
          variant="outline"
          disabled={busy !== null}
          aria-busy={busy === "markSent" || undefined}
          onClick={markSent}
        >
          {busy === "markSent" ? (
            <Loader2 aria-hidden="true" className="animate-spin" />
          ) : (
            <Send aria-hidden="true" />
          )}
          {t("markSent")}
        </Button>
      ) : null}
      {can("confirmed") ? (
        <Button
          type="button"
          disabled={busy !== null || props.lineCount === 0}
          title={props.lineCount === 0 ? t("needsLines") : undefined}
          aria-busy={busy === "previewConfirm" || undefined}
          onClick={openConfirm}
        >
          {busy === "previewConfirm" ? (
            <Loader2 aria-hidden="true" className="animate-spin" />
          ) : (
            <Check aria-hidden="true" />
          )}
          {t("confirm")}
        </Button>
      ) : null}
      {can("cancelled") ? (
        <Button
          type="button"
          variant="ghost"
          disabled={busy !== null}
          onClick={() => {
            setError(null);
            setCancelling(true);
          }}
        >
          <Ban aria-hidden="true" />
          {t(quotation ? "cancelQuotation" : "cancel")}
        </Button>
      ) : null}

      <Dialog
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-[560px]">
          <DialogTitle>{t("confirmTitle", { order: props.number })}</DialogTitle>
          <DialogDescription>{t("confirmText")}</DialogDescription>
          {preview?.changed ? <Alert variant="warning">{t("changedSince")}</Alert> : null}
          {negatives > 0 ? (
            <Alert variant="warning">{t("negativeWarning", { count: negatives })}</Alert>
          ) : null}
          <section aria-labelledby="confirm-stock-title" className="flex flex-col gap-2">
            <h3 id="confirm-stock-title" className="text-sm font-medium">
              {t("stockTitle")}
            </h3>
            {preview && preview.effects.length > 0 ? (
              <ul className="flex flex-col gap-1 text-sm" data-testid="confirm-stock">
                {preview.effects.map((effect, index) => (
                  <li
                    key={index}
                    className={
                      effect.negative
                        ? "flex items-start gap-2 rounded-md bg-warning-soft px-2 py-1 text-warning"
                        : "flex items-start gap-2 px-2 py-1"
                    }
                    data-negative={effect.negative || undefined}
                  >
                    {effect.negative ? (
                      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                    ) : null}
                    <span>
                      {effect.text}
                      {effect.negative ? <span className="sr-only"> {t("negative")}</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{t("noStock")}</p>
            )}
          </section>
          {error ? <Alert variant="danger">{error}</Alert> : null}
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button type="button" variant="outline" onClick={() => setPreview(null)}>
              {t("back")}
            </Button>
            <Button
              type="button"
              disabled={busy !== null}
              aria-busy={busy === "confirm" || undefined}
              onClick={async () => {
                if (!preview) return;
                const failed = await run("confirm", {
                  token: preview.token,
                  count: preview.count,
                  number: props.number,
                });
                if (failed) setError(failed);
                else setPreview(null);
              }}
            >
              {busy === "confirm" ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("confirmApply", { count: preview?.count ?? 1 })}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={cancelling}
        onOpenChange={(open) => {
          if (!open) setCancelling(false);
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-[480px]">
          <DialogTitle>
            {t(quotation ? "cancelQuotationTitle" : "cancelTitle", { order: props.number })}
          </DialogTitle>
          <DialogDescription>
            {props.status === "confirmed" ? t("cancelTextConfirmed") : t("cancelText")}
          </DialogDescription>
          {error ? <Alert variant="danger">{error}</Alert> : null}
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button type="button" variant="outline" autoFocus onClick={() => setCancelling(false)}>
              {t("back")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy !== null}
              aria-busy={busy === "cancel" || undefined}
              onClick={async () => {
                const failed = await run("cancel", input);
                if (failed) setError(failed);
                else setCancelling(false);
              }}
            >
              {busy === "cancel" ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t(quotation ? "cancelQuotation" : "cancelApply")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {dialog}
    </>
  );
}
