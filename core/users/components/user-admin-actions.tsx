"use client";

// Actions on a user's page (Settings > Users > a user; docs/design.md 11.3, 13.2–13.4): send the
// password reset e-mail (after a confirmation that says who gets it, round 2 L09), deactivate (a destructive confirmation that says what happens: every
// session ends at once, the access keys stop working) and reactivate (says what it cannot bring
// back). Deactivation and reactivation are one operation each, with "Undo" in the toast; the undo
// preview repeats the same notes. The last active admin is refused by the server, explained here.
import { KeyRound, Loader2, UserCheck, UserX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { useUndoToast } from "@/core/settings/components/use-undo-toast";
import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { toast } from "@/core/ui/toast";
import type { ApplyUndoAction, PreviewUndoAction } from "@/core/views/record/undo-dialog";

import type { UserActionState } from "../view-types";

export type SetUserActiveAction = (userId: string, active: boolean) => Promise<UserActionState>;
export type SendResetAction = (userId: string) => Promise<UserActionState>;

type Pending = "deactivate" | "reactivate" | "reset" | null;

export function UserAdminActions({
  userId,
  name,
  active,
  setActive,
  sendReset,
  previewUndo,
  applyUndo,
}: {
  userId: string;
  /** The user's display name, for the confirmation texts. */
  name: string;
  active: boolean;
  setActive: SetUserActiveAction;
  sendReset: SendResetAction;
  previewUndo: PreviewUndoAction;
  applyUndo: ApplyUndoAction;
}) {
  const t = useTranslations("users.actions");
  const tc = useTranslations("common");
  const router = useRouter();
  const { offer, dialog } = useUndoToast(previewUndo, applyUndo);
  const [confirming, setConfirming] = React.useState<Pending>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, startTransition] = React.useTransition();
  const [sending, startSending] = React.useTransition();

  const apply = (wanted: boolean) =>
    startTransition(async () => {
      setError(null);
      const result = await setActive(userId, wanted);
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      setConfirming(null);
      if (result.operationId) offer(result.message, result.operationId);
      else toast.add({ title: result.message, type: "info" });
      router.refresh();
    });

  const reset = () =>
    startSending(async () => {
      const result = await sendReset(userId);
      setConfirming(null);
      toast.add(
        result.status === "done"
          ? { title: result.message, type: "success" }
          : // An error stays until dismissed (docs/design.md 13.4).
            { title: result.message, type: "error", priority: "high", timeout: 0 },
      );
    });

  const deactivating = confirming === "deactivate";
  const resetting = confirming === "reset";

  return (
    <>
      {active ? (
        <Button
          variant="outline"
          onClick={() => setConfirming("reset")}
          disabled={sending}
          focusableWhenDisabled
          aria-busy={sending}
        >
          {sending ? (
            <Loader2 aria-hidden="true" className="animate-spin" />
          ) : (
            <KeyRound aria-hidden="true" />
          )}
          {t("sendReset")}
        </Button>
      ) : null}
      {active ? (
        <Button variant="destructive" onClick={() => setConfirming("deactivate")}>
          <UserX aria-hidden="true" />
          {t("deactivate")}
        </Button>
      ) : (
        <Button onClick={() => setConfirming("reactivate")}>
          <UserCheck aria-hidden="true" />
          {t("reactivate")}
        </Button>
      )}
      <Dialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) {
            setConfirming(null);
            setError(null);
          }
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-[480px]">
          <DialogTitle>
            {resetting
              ? t("resetTitle", { name })
              : deactivating
                ? t("deactivateTitle", { name })
                : t("reactivateTitle", { name })}
          </DialogTitle>
          <DialogDescription>
            {resetting ? t("resetText") : deactivating ? t("deactivateText") : t("reactivateText")}
          </DialogDescription>
          {error ? (
            <Alert variant="danger" role="alert">
              {error}
            </Alert>
          ) : null}
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button variant="outline" autoFocus onClick={() => setConfirming(null)}>
              {t("cancel")}
            </Button>
            {resetting ? (
              <Button onClick={reset} disabled={sending} focusableWhenDisabled aria-busy={sending}>
                {sending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                {t("resetConfirm")}
              </Button>
            ) : (
              <Button
                variant={deactivating ? "destructive" : "default"}
                onClick={() => apply(!deactivating)}
                disabled={busy}
                focusableWhenDisabled
                aria-busy={busy}
              >
                {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                {deactivating ? t("deactivateConfirm") : t("reactivateConfirm")}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
      {dialog}
    </>
  );
}
