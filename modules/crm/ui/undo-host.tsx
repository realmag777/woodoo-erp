"use client";

// Holds the undo dialog of a page whose rows come and go after a save (My activities: a row marked
// done moves to another group): the toast's "Undo" opens the dialog here, which stays mounted
// while the row that offered it re-renders elsewhere.
import * as React from "react";

import {
  UndoDialog,
  type ApplyUndoAction,
  type PreviewUndoAction,
} from "@/core/views/record/undo-dialog";

const OfferUndo = React.createContext<(operationId: string) => void>(() => {});

/** Opens the page's undo dialog for an operation. */
export function useOfferUndo(): (operationId: string) => void {
  return React.useContext(OfferUndo);
}

export function UndoHost({
  previewUndo,
  applyUndo,
  children,
}: {
  previewUndo: PreviewUndoAction;
  applyUndo: ApplyUndoAction;
  children: React.ReactNode;
}) {
  const [undoOf, setUndoOf] = React.useState<string | null>(null);
  return (
    <OfferUndo.Provider value={setUndoOf}>
      {children}
      <UndoDialog
        operationId={undoOf}
        onClose={() => setUndoOf(null)}
        previewUndo={previewUndo}
        applyUndo={applyUndo}
      />
    </OfferUndo.Provider>
  );
}
