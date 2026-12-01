"use client";

// The menu links of the sidebar and of the mobile drawer (docs/design.md 11.1): the current item
// with --accent, its text --accent-foreground and a 2 px --primary bar (aria-current="page");
// labels wrap to two lines rather than truncate (10). Collapsed (the 56 px rail): icons only, the
// label stays the link's accessible name and shows as a tooltip on hover and focus.
import { LockableLink } from "@/core/ui/lockable-link";
import { usePathname, useSearchParams } from "next/navigation";

import { cn } from "@/core/lib/utils";
import { Tooltip } from "@/core/ui/tooltip";

import { currentHref } from "../paths";

import type { ShellMenuItem } from "./shell-context";

const focusRing =
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";

function NavLink({
  item,
  current,
  collapsed,
  onNavigate,
}: {
  item: ShellMenuItem;
  current: boolean;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const link = (
    <LockableLink
      href={item.href}
      aria-current={current ? "page" : undefined}
      aria-label={collapsed ? item.label : undefined}
      onClick={onNavigate}
      className={cn(
        "flex min-h-10 items-center gap-2 rounded-md border-s-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground",
        "aria-[current=page]:border-primary aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-accent-foreground",
        "[&_svg]:size-5 [&_svg]:shrink-0 [&_svg]:stroke-[1.75]",
        collapsed && "justify-center px-0",
        focusRing,
      )}
    >
      {item.icon}
      {collapsed ? null : <span className="min-w-0 break-words">{item.label}</span>}
    </LockableLink>
  );
  return (
    <li>
      {collapsed ? (
        <Tooltip label={item.label} side="right">
          {link}
        </Tooltip>
      ) : (
        link
      )}
    </li>
  );
}

export function NavList({
  items,
  collapsed = false,
  onNavigate,
}: {
  items: readonly ShellMenuItem[];
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const search = useSearchParams();
  const current = currentHref(
    pathname,
    items.map((item) => item.href),
    new URLSearchParams(search.toString()),
  );
  const main = items.filter((item) => item.section === "main");
  const end = items.filter((item) => item.section === "end");
  const render = (list: readonly ShellMenuItem[]) =>
    list.map((item) => (
      <NavLink
        key={item.id}
        item={item}
        current={item.href === current}
        collapsed={collapsed}
        {...(onNavigate ? { onNavigate } : {})}
      />
    ));
  return (
    <div className="flex flex-1 flex-col justify-between gap-4">
      <ul className="flex flex-col gap-0.5">{render(main)}</ul>
      {end.length > 0 ? (
        <ul className="flex flex-col gap-0.5 border-t border-border pt-3">{render(end)}</ul>
      ) : null}
    </div>
  );
}
