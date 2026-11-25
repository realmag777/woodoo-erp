"use client";

// Command palette parts (docs/design.md 2.3, 4.2, 11.1): Base UI Dialog + Autocomplete, written
// here by hand (no cmdk: its dialog injects a <style> through react-remove-scroll). A dialog
// 640 px wide, 15 vh from the top on desktop, full screen below 768 px; the input filters an
// inline listbox (combobox pattern: arrow keys move, Enter runs, Escape closes); a polite live
// region announces the result count and the search state.
import { Autocomplete } from "@base-ui/react/autocomplete";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Search } from "lucide-react";
import type * as React from "react";

import { cn } from "@/core/lib/utils";

function CommandDialog({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-overlay transition-opacity duration-240 ease-standard data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <DialogPrimitive.Viewport className="fixed inset-0 z-50 flex items-stretch justify-center md:items-start md:px-4 md:pt-[15vh]">
          <DialogPrimitive.Popup
            data-slot="command"
            aria-label={title}
            className="flex w-full flex-col overflow-hidden bg-popover text-popover-foreground shadow-lg outline-none transition-[translate,opacity,scale] duration-240 ease-standard data-ending-style:opacity-0 data-starting-style:opacity-0 md:max-h-[min(36rem,80vh)] md:max-w-[640px] md:rounded-xl md:border md:border-border md:data-ending-style:scale-95 md:data-starting-style:scale-95"
          >
            <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
            {children}
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

const CommandClose = DialogPrimitive.Close;

/** The autocomplete of the palette: give it `open inline autoHighlight="always" keepHighlight`. */
const CommandRoot = Autocomplete.Root;

function CommandInput({
  className,
  ...props
}: Autocomplete.Input.Props & { "aria-label": string }) {
  return (
    <div className="flex items-center gap-2 border-b border-border px-4">
      <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <Autocomplete.Input
        className={cn(
          "h-12 w-full min-w-0 border-0 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground md:text-sm",
          className,
        )}
        {...props}
      />
    </div>
  );
}

function CommandList({ className, ...props }: Autocomplete.List.Props) {
  return (
    <Autocomplete.List
      className={cn(
        "min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 [scroll-padding-block:0.5rem]",
        className,
      )}
      {...props}
    />
  );
}

function CommandGroup({ className, ...props }: Autocomplete.Group.Props) {
  return <Autocomplete.Group className={cn("not-last:mb-2", className)} {...props} />;
}

function CommandGroupLabel({ className, ...props }: Autocomplete.GroupLabel.Props) {
  return (
    <Autocomplete.GroupLabel
      className={cn("px-2 pt-1 pb-1 text-xs font-medium text-muted-foreground", className)}
      {...props}
    />
  );
}

const CommandCollection = Autocomplete.Collection;

function CommandItem({ className, ...props }: Autocomplete.Item.Props) {
  return (
    <Autocomplete.Item
      className={cn(
        "flex min-h-10 cursor-default items-center gap-2 rounded-md px-2 text-base outline-none select-none [scroll-margin-block:0.5rem] data-highlighted:bg-accent data-highlighted:text-accent-foreground md:min-h-9 md:text-sm [&_svg]:size-4 [&_svg]:shrink-0",
        className,
      )}
      {...props}
    />
  );
}

function CommandEmpty({ className, ...props }: Autocomplete.Empty.Props) {
  return (
    <Autocomplete.Empty
      className={cn("px-4 py-6 text-center text-sm text-muted-foreground empty:hidden", className)}
      {...props}
    />
  );
}

function CommandStatus({ className, ...props }: Autocomplete.Status.Props) {
  return (
    <Autocomplete.Status
      className={cn("px-4 py-2 text-xs text-muted-foreground empty:hidden", className)}
      {...props}
    />
  );
}

function CommandFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2 text-xs text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export {
  CommandClose,
  CommandCollection,
  CommandDialog,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandRoot,
  CommandStatus,
};
