"use client";

// Rows per page (docs/design.md 11.2): 25, 50 or 100 (the model's sizes); back to page 1.
import { usePathname, useRouter, useSearchParams } from "next/navigation";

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
  return (
    <div className="flex items-center gap-2 text-sm [&_[data-slot=select-label]]:font-normal [&_[data-slot=select-label]]:text-muted-foreground [&_[data-slot=select-trigger]]:w-20">
      <SelectField
        label={label}
        options={sizes.map((size) => ({ value: String(size), label: String(size) }))}
        value={String(current)}
        onValueChange={(value) => {
          const next = new URLSearchParams(params);
          next.set("size", String(value));
          next.delete("page");
          router.push(`${pathname}?${next.toString()}`, { scroll: false });
        }}
      />
    </div>
  );
}
