"use client";

// Delete from a record page (DIRECTRICES 5.4, 3.6; docs/design.md 11.3, 13.2): the header's
// "More actions" menu holds "Delete", last and in the destructive colour; it asks first — a
// dialog naming the record, saying it can be undone, "Cancel" focused — then soft-deletes the
// record through the record service (one operation, the database's soft-delete guard asks for the
// delete level) and goes back to the list, whose toast offers "Undo". Shown only to people with
// the delete level on a model that deletes.
import { Loader2, MoreHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/core/ui/menu";

import type { DeleteState } from "../save-state";

export type DeleteAction = (input: { subject: string; id: string }) => Promise<DeleteState>;

export function DeleteRecordMenu({
  subject,
  recordId,
  title,
  listPath,
  remove,
}: {
  subject: string;
  recordId: string;
  title: string;
  listPath: string;
  remove: DeleteAction;
}) {
  const t = useTranslations("views.delete");
  const tc = useTranslations("common");
  const router = useRouter();
  const [asking, setAsking] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const result = await remove({ subject, id: recordId });
      if (result.status === "deleted") {
        const query = result.operationId ? `?deleted=${result.operationId}` : "";
        router.push(`${listPath}${query}`);
        return;
      }
      setError(result.message);
    } catch {
      setError(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Menu>
        <MenuTrigger
          ref={trigger}
          render={<Button variant="outline" size="icon" aria-label={t("more")} />}
        >
          <MoreHorizontal aria-hidden="true" />
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem className="text-destructive" onClick={() => setAsking(true)}>
            {t("action")}
          </MenuItem>
        </MenuContent>
      </Menu>
      <Dialog
        open={asking}
        onOpenChange={(open) => {
          if (!open) {
            setAsking(false);
            setError(null);
          }
        }}
      >
        <DialogContent
          closeLabel={tc("close")}
          className="md:max-w-[480px]"
          // Opened from a menu item: the focus goes back to the menu's button (13.6).
          finalFocus={() => trigger.current ?? true}
        >
          <DialogTitle>{t("title", { title })}</DialogTitle>
          <DialogDescription>{t("text")}</DialogDescription>
          {error ? (
            <Alert variant="danger" role="alert">
              {error}
            </Alert>
          ) : null}
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button variant="outline" autoFocus onClick={() => setAsking(false)}>
              {t("cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={confirm}
              disabled={busy}
              focusableWhenDisabled
              aria-busy={busy || undefined}
            >
              {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("confirm")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
