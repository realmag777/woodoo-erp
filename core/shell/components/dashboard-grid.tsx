// The dashboard grid (docs/design.md 11.6): the entries of `dashboard.widgets`, already filtered
// by module state and permission. 12 columns from 1024 px (a KPI spans 3, a list or chart 6),
// 2 columns from 768 px, 1 below; each widget loads in its own Suspense boundary with a skeleton
// and fails in its own error boundary.
import { Suspense } from "react";

import { cn } from "@/core/lib/utils";
import type { SlotEntry, WidgetSpan } from "@/core/slots";
import { componentOf } from "@/core/views/slot-outlet";

import { WidgetBoundary } from "./widget-boundary";

const spans: Record<WidgetSpan, string> = {
  3: "lg:col-span-3",
  6: "md:col-span-2 lg:col-span-6",
  12: "md:col-span-2 lg:col-span-12",
};

async function Widget({ entry, props }: { entry: SlotEntry; props: Record<string, unknown> }) {
  const Component = await componentOf(entry);
  return <Component {...props} />;
}

function WidgetSkeleton({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      aria-busy="true"
      className="flex h-32 flex-col gap-3 rounded-lg border border-border bg-card p-4 motion-safe:animate-pulse"
    >
      <div className="h-4 w-24 rounded bg-muted" />
      <div className="h-8 w-32 rounded-md bg-muted" />
    </div>
  );
}

export function DashboardGrid({
  entries,
  props,
  errorText,
  loadingLabel,
}: {
  entries: readonly SlotEntry[];
  props: Record<string, unknown>;
  errorText: string;
  loadingLabel: string;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-12">
      {entries.map((entry, index) => (
        <div key={`${entry.owner}:${index}`} className={cn("min-w-0", spans[entry.span ?? 3])}>
          <WidgetBoundary text={errorText}>
            <Suspense fallback={<WidgetSkeleton label={loadingLabel} />}>
              <Widget entry={entry} props={props} />
            </Suspense>
          </WidgetBoundary>
        </div>
      ))}
    </div>
  );
}
