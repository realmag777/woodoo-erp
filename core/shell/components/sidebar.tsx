"use client";

// The sidebar from 1024 px (docs/design.md 8.2, 11.1): 240 px, or a 56 px rail of icons with
// tooltips. The width is server-rendered from the cookie `woodoo_sidebar`; the toggle changes it
// at once and stores it through a server action. Below 1024 px the same menu is a drawer
// (mobile-nav.tsx).
import { ChevronsLeft, ChevronsRight } from "lucide-react";
import { LockableLink } from "@/core/ui/lockable-link";
import { useTranslations } from "next-intl";
import * as React from "react";

import { Wordmark } from "@/core/components/wordmark";
import { cn } from "@/core/lib/utils";
import { setSidebarAction } from "@/core/preferences/actions";
import type { SidebarState } from "@/core/preferences/sidebar";
import { Button } from "@/core/ui/button";
import { Tooltip } from "@/core/ui/tooltip";

import { NavList } from "./nav-list";
import type { ShellMenuItem } from "./shell-context";

export function Sidebar({
  items,
  initial,
  appName,
}: {
  items: readonly ShellMenuItem[];
  initial: SidebarState;
  appName: string;
}) {
  const t = useTranslations("shell.nav");
  const [state, setState] = React.useState(initial);
  const collapsed = state === "collapsed";

  function toggle() {
    const next: SidebarState = collapsed ? "expanded" : "collapsed";
    setState(next);
    const data = new FormData();
    data.set("sidebar", next);
    void setSidebarAction(data);
  }

  const toggleLabel = collapsed ? t("expand") : t("collapse");
  const ToggleIcon = collapsed ? ChevronsRight : ChevronsLeft;

  return (
    <aside
      data-state={state}
      className={cn(
        "sticky top-0 z-30 hidden h-dvh shrink-0 flex-col gap-4 border-e border-border bg-card px-2 py-3 lg:flex",
        collapsed ? "w-14" : "w-60",
      )}
    >
      <LockableLink
        href="/"
        aria-label={appName}
        className="flex h-10 items-center rounded-md px-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        {collapsed ? (
          <span className="[&_span]:sr-only">
            <Wordmark name={appName} />
          </span>
        ) : (
          <Wordmark name={appName} />
        )}
      </LockableLink>
      <nav aria-label={t("label")} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <NavList items={items} collapsed={collapsed} />
      </nav>
      <Tooltip label={toggleLabel} side="right" disabled={!collapsed}>
        <Button
          variant="ghost"
          size="sm"
          onClick={toggle}
          aria-label={collapsed ? toggleLabel : undefined}
          aria-expanded={!collapsed}
          className={cn(
            "w-full justify-start text-muted-foreground",
            collapsed && "justify-center",
          )}
        >
          <ToggleIcon aria-hidden="true" />
          {collapsed ? null : toggleLabel}
        </Button>
      </Tooltip>
    </aside>
  );
}
