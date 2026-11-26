"use client";

// A link of the app's own navigation (sidebar, drawer, breadcrumbs, back links, filter chips, the
// bulk editor's History link): an ordinary Next.js link, disabled while a page holds unsaved work
// (core/ui/leave-guard.ts) — a click does nothing, out of the tab order, `aria-disabled`, the
// progress cursor and the reason as its title.
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";

import { cn } from "@/core/lib/utils";

import { lockedClass, lockedLinkProps, usePendingLock } from "./leave-guard";

export function LockableLink({ className, onClick, ...props }: React.ComponentProps<typeof Link>) {
  const locked = usePendingLock();
  const t = useTranslations("views.leaveGuard");
  const lock = lockedLinkProps(locked, t("cue"));
  return (
    <Link
      {...props}
      {...lock}
      onClick={locked ? lock.onClick : onClick}
      className={cn(className, lockedClass)}
    />
  );
}
