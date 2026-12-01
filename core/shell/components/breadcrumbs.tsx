"use client";

// Breadcrumbs of the top bar (docs/design.md 11.1): from 1024 px the trail from the dashboard to
// the current page; below it only the current page's name. Built from the route on the client,
// since the shell does not re-render between pages.
import { ChevronRight } from "lucide-react";
import { LockableLink } from "@/core/ui/lockable-link";
import { usePathname, useSearchParams } from "next/navigation";

import { breadcrumbsFor, type CrumbLabels } from "../breadcrumbs";

export function Breadcrumbs({ labels, label }: { labels: CrumbLabels; label: string }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const crumbs = breadcrumbsFor(pathname, labels, new URLSearchParams(search.toString()));
  const current = crumbs.at(-1);
  return (
    <>
      <p className="min-w-0 truncate text-sm font-medium lg:hidden">{current?.label}</p>
      <nav aria-label={label} className="hidden min-w-0 lg:block">
        <ol className="flex min-w-0 flex-wrap items-center gap-1 text-sm">
          {crumbs.map((crumb, index) => {
            const last = index === crumbs.length - 1;
            return (
              <li key={crumb.href} className="flex min-w-0 items-center gap-1">
                {index > 0 ? (
                  <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
                ) : null}
                {last ? (
                  <span aria-current="page" className="truncate font-medium">
                    {crumb.label}
                  </span>
                ) : (
                  <LockableLink
                    href={crumb.href}
                    className="truncate rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {crumb.label}
                  </LockableLink>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
    </>
  );
}
