"use client";

// "Mark done" of My activities: one save of the activity's `done` (a partial form through the
// record service, one operation), then the toast with "Undo" (docs/design.md 13.4), whose dialog
// the page holds (UndoHost): once saved, the row moves to "Done".
import { Check, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { Button } from "@/core/ui/button";
import { toast } from "@/core/ui/toast";
import type { SaveAction } from "@/core/views/record/form-view";
import { initialSaveState } from "@/core/views/save-state";

import { useOfferUndo } from "./undo-host";

type ModuleT = (key: string, values?: Record<string, string | number>) => string;

const TOAST_WITH_ACTION_MS = 10_000;

export function MarkDone({ id, title, save }: { id: string; title: string; save: SaveAction }) {
  // A module's catalog: next-intl's types know the core's only (keys checked by tests/i18n).
  const t = useTranslations("crm.mine" as never) as unknown as ModuleT;
  const tf = useTranslations("views.form");
  const router = useRouter();
  const offerUndo = useOfferUndo();
  const [busy, setBusy] = React.useState(false);

  async function markDone() {
    const form = new FormData();
    form.set("__subject", "crm.activity");
    form.set("__id", id);
    form.set("__fields", "done");
    form.set("done", "on");
    setBusy(true);
    try {
      const state = await save(initialSaveState, form);
      if (state.status === "error") {
        toast.add({ title: state.formError ?? t("failed"), type: "error", priority: "high" });
        return;
      }
      if (state.operationId) {
        const operationId = state.operationId;
        const toastId: string = toast.add({
          title: t("doneToast", { title }),
          type: "success",
          timeout: TOAST_WITH_ACTION_MS,
          actionProps: {
            children: tf("undo"),
            onClick: () => {
              toast.close(toastId);
              offerUndo(operationId);
            },
          },
        });
      }
      router.refresh();
    } catch {
      toast.add({ title: t("failed"), type: "error", priority: "high" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      variant="outline"
      size="sm"
      onClick={markDone}
      disabled={busy}
      focusableWhenDisabled
      aria-busy={busy || undefined}
      aria-label={t("markDoneOf", { title })}
    >
      {busy ? (
        <Loader2 aria-hidden="true" className="animate-spin" />
      ) : (
        <Check aria-hidden="true" />
      )}
      {t("markDone")}
    </Button>
  );
}
