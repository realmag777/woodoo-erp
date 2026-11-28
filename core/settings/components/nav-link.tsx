"use client";

// A link to a Settings section (docs/design.md 11.1, 11.8). "nav": the 220 px side navigation,
// the current section marked with --accent and a 2 px --primary bar (aria-current="page").
// "list": a row of the section list on /settings (the entry point below 768 px), with its
// description. The current page comes from the URL on the client, since the settings layout
// does not re-render between sections.
import {
  Blocks,
  Building2,
  ChevronRight,
  Hash,
  History,
  KeyRound,
  Languages,
  Percent,
  SlidersHorizontal,
  User,
  Users,
  Webhook,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/core/lib/utils";

import type { SettingsIcon } from "../sections";

const icons: Record<SettingsIcon, typeof User> = {
  user: User,
  building: Building2,
  languages: Languages,
  percent: Percent,
  hash: Hash,
  users: Users,
  sliders: SlidersHorizontal,
  blocks: Blocks,
  history: History,
  key: KeyRound,
  webhook: Webhook,
};

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export function SettingsNavLink({
  href,
  icon,
  label,
  description,
  variant,
}: {
  href: string;
  icon: SettingsIcon;
  label: string;
  description: string;
  variant: "nav" | "list";
}) {
  const pathname = usePathname();
  const current = pathname === href || pathname.startsWith(`${href}/`);
  const Icon = icons[icon];

  if (variant === "list") {
    return (
      <li>
        <Link
          href={href}
          className={cn(
            "flex min-h-14 items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 hover:bg-accent hover:text-accent-foreground",
            focusRing,
          )}
        >
          <Icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-medium">{label}</span>
            <span className="text-xs text-muted-foreground">{description}</span>
          </span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      </li>
    );
  }

  return (
    <li>
      <Link
        href={href}
        aria-current={current ? "page" : undefined}
        className={cn(
          "flex items-center gap-2 rounded-md border-s-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground",
          "aria-[current=page]:border-primary aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-accent-foreground",
          focusRing,
        )}
      >
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        {label}
      </Link>
    </li>
  );
}
