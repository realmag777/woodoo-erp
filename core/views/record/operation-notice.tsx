"use client";

// After a write that took the person to another page — a record created on its own page (the
// create form goes to the new record with `?created=<operation id>`), a record deleted from its
// page (back to the list with `?deleted=<operation id>`): the toast ("Created", "Deleted") with
// "Undo" (docs/design.md 13.4), which opens the undo preview of that operation (13.3). The
// parameter leaves the address at once, so a reload or a shared link does not repeat it. The page
// always renders the notice (operation or not), so it stays mounted — with its dialog — after the
// address loses the parameter.
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { toast } from "@/core/ui/toast";

import { UndoDialog, type ApplyUndoAction, type PreviewUndoAction } from "./undo-dialog";

const TOAST_WITH_ACTION_MS = 10_000;

export function OperationNotice({
  operationId,
  param,
  afterUndo,
  previewUndo,
  applyUndo,
}: {
  operationId: string | null;
  /** The address parameter that carried it, and the toast's text: "created" or "deleted". */
  param: "created" | "deleted";
  /** Where to go once the undo is applied (a created record cancelled: its list); else stay. */
  afterUndo?: string;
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
      title: t(param),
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
    rest.delete(param);
    const query = rest.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [operationId, param, pathname, router, t]);

  return (
    <UndoDialog
      operationId={undoOf}
      onClose={() => setUndoOf(null)}
      previewUndo={previewUndo}
      applyUndo={applyUndo}
      {...(afterUndo ? { onApplied: () => router.push(afterUndo) } : {})}
    />
  );
}
