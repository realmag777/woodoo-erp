"use client";

// Bottom drawer for screens below 768 px (docs/design.md 2.3, 11.2: filters and sort): Base UI
// Drawer, swipe down or Escape to dismiss, focus trapped and returned to the trigger.
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import { X } from "lucide-react";

import { cn } from "@/core/lib/utils";

import { Button } from "./button";

function Drawer(props: DrawerPrimitive.Root.Props) {
  return <DrawerPrimitive.Root swipeDirection="down" {...props} />;
}

const DrawerTrigger = DrawerPrimitive.Trigger;
const DrawerClose = DrawerPrimitive.Close;

function DrawerContent({
  className,
  children,
  closeLabel,
  ...props
}: DrawerPrimitive.Popup.Props & { closeLabel: string }) {
  return (
    <DrawerPrimitive.Portal>
      <DrawerPrimitive.Backdrop className="fixed inset-0 z-50 bg-overlay opacity-[calc(1-var(--drawer-swipe-progress,0))] transition-opacity duration-240 ease-standard data-ending-style:opacity-0 data-starting-style:opacity-0" />
      <DrawerPrimitive.Viewport className="fixed inset-0 z-50 flex items-end">
        <DrawerPrimitive.Popup
          data-slot="drawer"
          className={cn(
            "relative flex max-h-[90dvh] w-full flex-col gap-4 overflow-y-auto overscroll-contain rounded-t-xl border border-border bg-popover p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-popover-foreground shadow-lg outline-none [transform:translateY(var(--drawer-swipe-movement-y,0px))] transition-transform duration-240 ease-standard data-ending-style:[transform:translateY(100%)] data-starting-style:[transform:translateY(100%)]",
            className,
          )}
          {...props}
        >
          <DrawerPrimitive.Content className="flex flex-col gap-4">
            {children}
          </DrawerPrimitive.Content>
          <DrawerPrimitive.Close
            aria-label={closeLabel}
            render={<Button variant="ghost" size="icon" className="absolute top-2 right-2" />}
          >
            <X aria-hidden="true" />
          </DrawerPrimitive.Close>
        </DrawerPrimitive.Popup>
      </DrawerPrimitive.Viewport>
    </DrawerPrimitive.Portal>
  );
}

function DrawerTitle({ className, ...props }: DrawerPrimitive.Title.Props) {
  return (
    <DrawerPrimitive.Title className={cn("pe-10 text-lg font-semibold", className)} {...props} />
  );
}

/** A drawer from the left (the app menu below 1024 px, docs/design.md 11.1): 280 px, max 85 vw. */
function SideDrawer(props: DrawerPrimitive.Root.Props) {
  return <DrawerPrimitive.Root swipeDirection="left" {...props} />;
}

function SideDrawerContent({
  className,
  children,
  closeLabel,
  ...props
}: DrawerPrimitive.Popup.Props & { closeLabel: string }) {
  return (
    <DrawerPrimitive.Portal>
      <DrawerPrimitive.Backdrop className="fixed inset-0 z-50 bg-overlay opacity-[calc(1-var(--drawer-swipe-progress,0))] transition-opacity duration-240 ease-standard data-ending-style:opacity-0 data-starting-style:opacity-0" />
      <DrawerPrimitive.Viewport className="fixed inset-0 z-50 flex items-stretch justify-start">
        <DrawerPrimitive.Popup
          data-slot="side-drawer"
          className={cn(
            "relative flex h-full w-[280px] max-w-[85vw] flex-col gap-4 overflow-y-auto overscroll-contain rounded-e-xl border-e border-border bg-popover p-4 text-popover-foreground shadow-lg outline-none [transform:translateX(var(--drawer-swipe-movement-x,0px))] transition-transform duration-240 ease-standard data-ending-style:[transform:translateX(-100%)] data-starting-style:[transform:translateX(-100%)]",
            className,
          )}
          {...props}
        >
          <DrawerPrimitive.Content className="flex flex-1 flex-col gap-4">
            {children}
          </DrawerPrimitive.Content>
          <DrawerPrimitive.Close
            aria-label={closeLabel}
            render={<Button variant="ghost" size="icon" className="absolute top-2 right-2" />}
          >
            <X aria-hidden="true" />
          </DrawerPrimitive.Close>
        </DrawerPrimitive.Popup>
      </DrawerPrimitive.Viewport>
    </DrawerPrimitive.Portal>
  );
}

/**
 * A sheet from the right (record details, e.g. an audit entry): 480 px, the full width on small
 * screens. Escape, the close button or a swipe to the right close it.
 */
function SheetDrawer(props: DrawerPrimitive.Root.Props) {
  return <DrawerPrimitive.Root swipeDirection="right" {...props} />;
}

function SheetDrawerContent({
  className,
  children,
  closeLabel,
  ...props
}: DrawerPrimitive.Popup.Props & { closeLabel: string }) {
  return (
    <DrawerPrimitive.Portal>
      <DrawerPrimitive.Backdrop className="fixed inset-0 z-50 bg-overlay opacity-[calc(1-var(--drawer-swipe-progress,0))] transition-opacity duration-240 ease-standard data-ending-style:opacity-0 data-starting-style:opacity-0" />
      <DrawerPrimitive.Viewport className="fixed inset-0 z-50 flex items-stretch justify-end">
        <DrawerPrimitive.Popup
          data-slot="sheet-drawer"
          className={cn(
            "relative flex h-full w-[480px] max-w-full flex-col gap-4 overflow-y-auto overscroll-contain border-s border-border bg-popover p-4 text-popover-foreground shadow-lg outline-none [transform:translateX(var(--drawer-swipe-movement-x,0px))] transition-transform duration-240 ease-standard data-ending-style:[transform:translateX(100%)] data-starting-style:[transform:translateX(100%)] md:p-6",
            className,
          )}
          {...props}
        >
          <DrawerPrimitive.Content className="flex flex-1 flex-col gap-4">
            {children}
          </DrawerPrimitive.Content>
          <DrawerPrimitive.Close
            aria-label={closeLabel}
            render={<Button variant="ghost" size="icon" className="absolute top-2 right-2" />}
          >
            <X aria-hidden="true" />
          </DrawerPrimitive.Close>
        </DrawerPrimitive.Popup>
      </DrawerPrimitive.Viewport>
    </DrawerPrimitive.Portal>
  );
}

export {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
  SheetDrawer,
  SheetDrawerContent,
  SideDrawer,
  SideDrawerContent,
};
