"use client";

// Below 768 px each Settings section is its own page with a back link to the section list
// (docs/design.md 11.8). Hidden on /settings itself and from 768 px, where the side navigation
// is always visible.
import { ChevronLeft } from "lucide-react";
import { LockableLink } from "@/core/ui/lockable-link";
import { usePathname } from "next/navigation";

export function SettingsBackLink({ label }: { label: string }) {
  const pathname = usePathname();
  // Not on /settings, and not on a record page (/settings/users/<id>): that has its own link.
  if (pathname === "/settings" || pathname.split("/").length > 3) return null;
  return (
    <LockableLink
      href="/settings"
      className="mb-4 inline-flex min-h-10 items-center gap-1 self-start rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:hidden"
    >
      <ChevronLeft aria-hidden="true" className="size-4" />
      {label}
    </LockableLink>
  );
}
