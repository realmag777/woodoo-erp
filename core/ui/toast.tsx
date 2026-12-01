"use client";

// Toasts (docs/design.md 13.4) on Base UI Toast, not Sonner (Sonner injects a <style> at
// runtime, 4.1). Bottom-right 24 px from the edges on desktop, bottom-centre on mobile, at most
// 3 visible, z-index 70 — on a phone, under an open dialog or sheet (a bottom sheet there), so a
// toast never covers its buttons (round 2, D1 review). Success/info 5 s, with an action 10 s, errors stay until dismissed
// (`timeout: 0`). High priority toasts are announced as alerts, the rest as status.
import { Toast as ToastPrimitive } from "@base-ui/react/toast";
import { AlertCircle, Check, Info, Loader2, TriangleAlert, X } from "lucide-react";
import type * as React from "react";

import { cn } from "@/core/lib/utils";

import { Button } from "./button";

/** Toast types with their own icon. */
export type ToastType = "success" | "info" | "warning" | "error" | "loading";

/** The shared toast manager: `toast.add({ title, type, timeout, priority })` from any client code. */
const toast = ToastPrimitive.createToastManager();

const icons: Record<ToastType, React.ReactNode> = {
  success: <Check aria-hidden="true" className="text-success" />,
  info: <Info aria-hidden="true" className="text-info" />,
  warning: <TriangleAlert aria-hidden="true" className="text-warning" />,
  error: <AlertCircle aria-hidden="true" className="text-danger" />,
  loading: <Loader2 aria-hidden="true" className="animate-spin" />,
};

function ToastIcon({ type }: { type: string | undefined }) {
  const icon = type && type in icons ? icons[type as ToastType] : null;
  if (!icon) return null;
  return <span className="mt-0.5 shrink-0 [&_svg:not([class*='size-'])]:size-4">{icon}</span>;
}

function ToastList({ closeLabel }: { closeLabel: string }) {
  const { toasts } = ToastPrimitive.useToastManager();
  return toasts.map((item) => (
    <ToastPrimitive.Root
      key={item.id}
      toast={item}
      data-slot="toast"
      className={cn(
        "absolute right-0 bottom-0 z-[calc(1000-var(--toast-index))] w-full origin-bottom rounded-lg border border-border bg-popover text-popover-foreground shadow-lg select-none",
        "[--gap:0.75rem] [--peek:0.75rem] [--scale:calc(max(0,1-(var(--toast-index)*0.1)))] [--shrink:calc(1-var(--scale))] [--height:var(--toast-frontmost-height,var(--toast-height))] [--offset-y:calc(var(--toast-offset-y)*-1+calc(var(--toast-index)*var(--gap)*-1)+var(--toast-swipe-movement-y))]",
        "h-(--height) [transform:translateX(var(--toast-swipe-movement-x))_translateY(calc(var(--toast-swipe-movement-y)-(var(--toast-index)*var(--peek))-(var(--shrink)*var(--height))))_scale(var(--scale))] [transition:transform_240ms_var(--ease-standard),opacity_240ms,height_180ms]",
        "after:absolute after:top-full after:left-0 after:h-[calc(var(--gap)+1px)] after:w-full after:content-['']",
        "data-expanded:h-(--toast-height) data-expanded:[transform:translateX(var(--toast-swipe-movement-x))_translateY(var(--offset-y))]",
        "data-limited:opacity-0 data-starting-style:[transform:translateY(150%)] data-ending-style:opacity-0",
      )}
    >
      <ToastPrimitive.Content className="flex h-full items-start gap-3 overflow-hidden p-4 transition-opacity duration-240 data-behind:opacity-0 data-expanded:opacity-100">
        <ToastIcon type={item.type} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <ToastPrimitive.Title className="text-sm font-medium" />
          <ToastPrimitive.Description className="text-sm text-muted-foreground" />
          {/* "Undo" and other follow-ups (design.md 13.4): rendered only when actionProps are set. */}
          {item.actionProps ? (
            <ToastPrimitive.Action
              render={<Button variant="outline" size="sm" className="mt-1 self-start" />}
            />
          ) : null}
        </div>
        <ToastPrimitive.Close
          aria-label={closeLabel}
          render={<Button variant="ghost" size="icon" className="-my-2 -me-2" />}
        >
          <X aria-hidden="true" />
        </ToastPrimitive.Close>
      </ToastPrimitive.Content>
    </ToastPrimitive.Root>
  ));
}

/** Mount once near the root; `closeLabel` is the i18n label of each toast's close button. */
function Toaster({
  children,
  closeLabel,
  ...props
}: Omit<ToastPrimitive.Provider.Props, "toastManager"> & { closeLabel: string }) {
  return (
    <ToastPrimitive.Provider toastManager={toast} limit={3} timeout={5000} {...props}>
      {children}
      <ToastPrimitive.Portal>
        <ToastPrimitive.Viewport
          data-slot="toast-viewport"
          className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-70 mx-auto w-auto max-w-sm max-md:[body:has([data-slot=dialog],[data-slot=sheet-drawer])_&]:z-40 md:right-6 md:bottom-6 md:left-auto md:mx-0 md:w-full"
        >
          <ToastList closeLabel={closeLabel} />
        </ToastPrimitive.Viewport>
      </ToastPrimitive.Portal>
    </ToastPrimitive.Provider>
  );
}

export { Toaster, toast };
