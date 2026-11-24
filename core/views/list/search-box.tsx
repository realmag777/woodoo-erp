"use client";

// List search (docs/design.md 11.2): updates `?q=` 300 ms after typing stops, at once on Enter;
// the page goes back to 1. The URL is the state, so the server renders the result.
import { Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as React from "react";

import { Input } from "@/core/ui/input";

const DEBOUNCE_MS = 300;

export function SearchBox({ label, placeholder }: { label: string; placeholder: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const current = params.get("q") ?? "";
  const [text, setText] = React.useState(current);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const go = React.useCallback(
    (value: string) => {
      const next = new URLSearchParams(params);
      const trimmed = value.trim();
      if (trimmed === (params.get("q") ?? "")) return;
      if (trimmed) next.set("q", trimmed);
      else next.delete("q");
      next.delete("page");
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );

  React.useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <form
      role="search"
      className="relative min-w-0 flex-1 md:max-w-sm"
      onSubmit={(event) => {
        event.preventDefault();
        clearTimeout(timer.current);
        go(text);
      }}
    >
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        type="search"
        name="q"
        aria-label={label}
        placeholder={placeholder}
        value={text}
        maxLength={200}
        onChange={(event) => {
          const value = event.target.value;
          setText(value);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => go(value), DEBOUNCE_MS);
        }}
        className="ps-9"
      />
    </form>
  );
}
