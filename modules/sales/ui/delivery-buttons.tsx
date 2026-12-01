"use client";

// "Validate" and "Cancel" of a draft delivery note (docs/design.md 13.2): each asks first —
// validating takes the stock out of the warehouse and is final (no undo; returns are on the
// ROADMAP); cancelling can be undone. Each is one operation; the page is then read again.
import { Ban, CheckCheck, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { useUndoToast } from "@/core/settings/components/use-undo-toast";
import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { toast } from "@/core/ui/toast";
import type { RecordSlotProps } from "@/core/views/module-page";

type ModuleT = (key: string, values?: Record<string, string | number>) => string;

export interface DeliveryButtonsProps {
  readonly deliveryId: string;
  readonly number: string;
  readonly version: string;
  readonly actions: RecordSlotProps["actions"];
}

export function DeliveryButtons(props: DeliveryButtonsProps) {
  const t = useTranslations("sales.deliveries" as never) as unknown as ModuleT;
  const tc = useTranslations("common");
  const router = useRouter();
  const { offer, dialog } = useUndoToast(props.actions.previewUndo, props.actions.applyUndo);
  const [asking, setAsking] = React.useState<"validate" | "cancel" | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const command = props.actions.command;
  if (!command) return null;

  async function run(name: "validateDelivery" | "cancelDelivery") {
    if (!command) return;
    setBusy(true);
    setError(null);
    try {
      const result = await command({
        module: "sales",
        command: name,
        input: { deliveryId: props.deliveryId, expectedVersion: props.version },
      });
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      setAsking(null);
      // A validation is final: a plain toast, without "Undo".
      if (name === "cancelDelivery" && result.operationId) {
        offer(result.message ?? t("done"), result.operationId, result.undoable);
      } else {
        toast.add({ title: result.message ?? t("done"), type: "success" });
      }
      router.refresh();
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  const ask = (what: "validate" | "cancel") => {
    setError(null);
    setAsking(what);
  };

  return (
    <>
      <Button type="button" onClick={() => ask("validate")}>
        <CheckCheck aria-hidden="true" />
        {t("validate")}
      </Button>
      <Button type="button" variant="ghost" onClick={() => ask("cancel")}>
        <Ban aria-hidden="true" />
        {t("cancel")}
      </Button>
      <Dialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-[480px]">
          <DialogTitle>
            {t(asking === "cancel" ? "cancelTitle" : "validateTitle", { delivery: props.number })}
          </DialogTitle>
          <DialogDescription>
            {t(asking === "cancel" ? "cancelText" : "validateText")}
          </DialogDescription>
          {error ? <Alert variant="danger">{error}</Alert> : null}
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button type="button" variant="outline" autoFocus onClick={() => setAsking(null)}>
              {t("back")}
            </Button>
            <Button
              type="button"
              variant={asking === "cancel" ? "destructive" : "default"}
              disabled={busy}
              aria-busy={busy || undefined}
              onClick={() => run(asking === "cancel" ? "cancelDelivery" : "validateDelivery")}
            >
              {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t(asking === "cancel" ? "cancelApply" : "validateApply")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {dialog}
    </>
  );
}
