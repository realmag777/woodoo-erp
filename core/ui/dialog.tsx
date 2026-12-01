"use client";

// Dialog (docs/design.md 2.3, 3.7, 8.5, 13.6): Base UI Dialog with our tokens. Centred on
// screens from 768 px (max width per use), a full-width sheet from the bottom below 768 px.
// Focus is trapped and returns to the trigger; Escape closes; the close button has an i18n label.
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import * as React from "react";

import { cn } from "@/core/lib/utils";

import { Button } from "./button";

/** A press outside this soon after opening is the second click of a double click, not a "close". */
const OPENING_GRACE_MS = 500;

/**
 * The dialog root. A double click on the button that opens a dialog would land its second click
 * on the backdrop and close it at once (user testing P, "Validar"): that press is ignored.
 */
function Dialog<Payload>(props: DialogPrimitive.Root.Props<Payload>) {
  const { open, onOpenChange } = props;
  const openedAt = React.useRef(0);
  React.useEffect(() => {
    if (open) openedAt.current = Date.now();
  }, [open]);
  return (
    <DialogPrimitive.Root<Payload>
      {...props}
      onOpenChange={(next, details) => {
        if (next) openedAt.current = Date.now();
        else if (
          details.reason === "outside-press" &&
          Date.now() - openedAt.current < OPENING_GRACE_MS
        ) {
          details.cancel();
          return;
        }
        onOpenChange?.(next, details);
      }}
    />
  );
}
const DialogTrigger = DialogPrimitive.Trigger;
const DialogClose = DialogPrimitive.Close;

function DialogContent({
  className,
  children,
  closeLabel,
  ...props
}: DialogPrimitive.Popup.Props & { closeLabel: string }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-overlay transition-opacity duration-240 ease-standard data-ending-style:opacity-0 data-starting-style:opacity-0" />
      <DialogPrimitive.Popup
        data-slot="dialog"
        className={cn(
          "fixed inset-x-0 bottom-0 z-50 flex max-h-[90dvh] flex-col gap-4 overflow-y-auto rounded-t-xl border border-border bg-popover p-4 text-popover-foreground shadow-lg outline-none transition-[translate,opacity,scale] duration-240 ease-standard data-ending-style:translate-y-4 data-ending-style:opacity-0 data-starting-style:translate-y-4 data-starting-style:opacity-0",
          "md:inset-x-auto md:top-1/2 md:bottom-auto md:left-1/2 md:max-h-[85vh] md:w-[calc(100vw-3rem)] md:max-w-2xl md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-xl md:p-6 md:data-ending-style:translate-y-[-50%] md:data-ending-style:scale-95 md:data-starting-style:translate-y-[-50%] md:data-starting-style:scale-95",
          className,
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close
          aria-label={closeLabel}
          render={
            <Button
              variant="ghost"
              size="icon"
              className="absolute top-2 right-2 md:top-4 md:right-4"
            />
          }
        >
          <X aria-hidden="true" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("pe-10 text-lg font-semibold", className)}
      {...props}
    />
  );
}

function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger };
