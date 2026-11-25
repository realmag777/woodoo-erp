"use client";

// After a record is created on its own page (the create form goes to the new record with
// `?created=<operation id>`): the "Created" toast with "Undo" (docs/design.md 13.4), which opens
// the undo preview of that operation (13.3). The parameter leaves the address at once, so a
// reload or a shared link does not repeat it. An applied undo cancels the record: back to the list.
// The record page always renders it (operation or not), so it stays mounted — with its dialog —
// after the address loses the parameter.
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { toast } from "@/core/ui/toast";

import { UndoDialog, type ApplyUndoAction, type PreviewUndoAction } from "./undo-dialog";

const TOAST_WITH_ACTION_MS = 10_000;

export function CreatedNotice({
  operationId,
  listPath,
  previewUndo,
  applyUndo,
}: {
  operationId: string | null;
  listPath: string;
  previewUndo: PreviewUndoAction;
  applyUndo: ApplyUndoAction;
}) {
  const t = useTranslations("views.form");
  const router = useRouter();
  const pathname = usePathname();
  const [undoOf, setUndoOf] = React.useState<string | null>(null);
  const shown = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!operationId || shown.current === operationId) return;
    shown.current = operationId;
    const toastId: string = toast.add({
      title: t("created"),
      type: "success",
      timeout: TOAST_WITH_ACTION_MS,
      actionProps: {
        children: t("undo"),
        onClick: () => {
          toast.close(toastId);
          setUndoOf(operationId);
        },
      },
    });
    const rest = new URLSearchParams(window.location.search);
    rest.delete("created");
    const query = rest.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [operationId, pathname, router, t]);

  return (
    <UndoDialog
      operationId={undoOf}
      onClose={() => setUndoOf(null)}
      previewUndo={previewUndo}
      applyUndo={applyUndo}
      onApplied={() => router.push(listPath)}
    />
  );
}
