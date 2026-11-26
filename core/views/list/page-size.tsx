"use client";

// Rows per page (docs/design.md 11.2): 25, 50 or 100 (the model's sizes); back to page 1.
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";

import { usePendingLock } from "@/core/ui/leave-guard";
import { SelectField } from "@/core/ui/select";

export function PageSizeSelect({
  label,
  sizes,
  current,
}: {
  label: string;
  sizes: readonly number[];
  current: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // While a page holds unsaved work, nothing changes its address (core/ui/leave-guard.ts).
  const locked = usePendingLock();
  const tl = useTranslations("views.leaveGuard");
  return (
    <div className="flex items-center gap-2 text-sm [&_[data-slot=select-label]]:font-normal [&_[data-slot=select-label]]:text-muted-foreground [&_[data-slot=select-trigger]]:w-20">
      <SelectField
        label={label}
        options={sizes.map((size) => ({ value: String(size), label: String(size) }))}
        value={String(current)}
        disabled={locked}
        triggerProps={locked ? { title: tl("cue"), className: "cursor-progress" } : {}}
        onValueChange={(value) => {
          if (locked) return;
          const next = new URLSearchParams(params);
          next.set("size", String(value));
          next.delete("page");
          router.push(`${pathname}?${next.toString()}`, { scroll: false });
        }}
      />
    </div>
  );
}
