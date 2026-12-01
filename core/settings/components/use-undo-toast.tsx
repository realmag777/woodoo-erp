"use client";

// After a Settings save (docs/design.md 13.3, 13.4): a success toast with "Undo" for 10 s, which
// closes itself and opens the undo preview — it never undoes silently. Without the right to undo
// (`undoable` false), the success toast alone.
import { useTranslations } from "next-intl";
import * as React from "react";

import { toast } from "@/core/ui/toast";
import {
  UndoDialog,
  type ApplyUndoAction,
  type PreviewUndoAction,
} from "@/core/views/record/undo-dialog";

const TOAST_WITH_ACTION_MS = 10_000;

export function useUndoToast(previewUndo: PreviewUndoAction, applyUndo: ApplyUndoAction) {
  const t = useTranslations("views.form");
  const [undoOf, setUndoOf] = React.useState<string | null>(null);

  const offer = React.useCallback(
    (title: string, operationId: string, undoable = true) => {
      // Not the person's to undo: the success alone, no "Undo" that would be refused.
      if (!undoable) {
        toast.add({ title, type: "success" });
        return;
      }
      const toastId: string = toast.add({
        title,
        type: "success",
        timeout: TOAST_WITH_ACTION_MS,
        actionProps: {
          children: t("undo"),
          // The toast closes: on small screens it would cover the undo dialog's buttons.
          onClick: () => {
            toast.close(toastId);
            setUndoOf(operationId);
          },
        },
      });
    },
    [t],
  );

  const dialog = (
    <UndoDialog
      operationId={undoOf}
      onClose={() => setUndoOf(null)}
      previewUndo={previewUndo}
      applyUndo={applyUndo}
    />
  );
  return { offer, dialog };
}
