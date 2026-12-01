"use client";

// The "Deshacer" button of a stock adjustment's row (round 2, P02): opens the core's undo dialog
// (preview of the opposite move, then apply), which refreshes the page once applied.
import { Undo2 } from "lucide-react";
import * as React from "react";

import { Button } from "@/core/ui/button";
import {
  UndoDialog,
  type ApplyUndoAction,
  type PreviewUndoAction,
} from "@/core/views/record/undo-dialog";

export function UndoMoveButton({
  operationId,
  label,
  title,
  previewUndo,
  applyUndo,
}: {
  operationId: string;
  label: string;
  /** Accessible name with the move's reason ("Deshacer el ajuste: Recuento…"). */
  title: string;
  previewUndo: PreviewUndoAction;
  applyUndo: ApplyUndoAction;
}) {
  const [open, setOpen] = React.useState<string | null>(null);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={title}
        onClick={() => setOpen(operationId)}
      >
        <Undo2 aria-hidden="true" />
        {label}
      </Button>
      <UndoDialog
        operationId={open}
        onClose={() => setOpen(null)}
        previewUndo={previewUndo}
        applyUndo={applyUndo}
      />
    </>
  );
}
