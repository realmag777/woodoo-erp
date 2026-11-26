"use client";

// List search (docs/design.md 11.2): updates `?q=` 300 ms after typing stops, at once on Enter;
// the page goes back to 1. The URL is the state, so the server renders the result. The box shows
// the term the server searched (`term`: trimmed, at most 200 characters), also after back and
// forward navigation.
import { Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import * as React from "react";

import { useTranslations } from "next-intl";

import { Input } from "@/core/ui/input";
import { lockedClass, usePendingLock } from "@/core/ui/leave-guard";

const DEBOUNCE_MS = 300;

export function SearchBox({
  label,
  placeholder,
  term,
}: {
  label: string;
  placeholder: string;
  /** The search the server ran. */
  term: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [text, setText] = React.useState(term);
  const [searched, setSearched] = React.useState(term);
  // While a page holds unsaved work, a new search (a new address) waits (core/ui/leave-guard.ts).
  const locked = usePendingLock();
  const tl = useTranslations("views.leaveGuard");
  // A new search from the server (typing settled, back/forward): show it, unless the box
  // already says the same (trailing spaces while typing are kept).
  if (term !== searched) {
    setSearched(term);
    if (term !== text.trim()) setText(term);
  }
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const go = React.useCallback(
    (value: string) => {
      const next = new URLSearchParams(params);
      if (locked) return;
      const trimmed = value.trim();
      if (trimmed === (params.get("q") ?? "")) return;
      if (trimmed) next.set("q", trimmed);
      else next.delete("q");
      next.delete("page");
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [params, pathname, router, locked],
  );

  React.useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <form
      role="search"
      className="relative min-w-40 flex-1 md:max-w-sm"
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
        readOnly={locked}
        {...(locked ? { "aria-disabled": true, title: tl("cue") } : {})}
        onChange={(event) => {
          const value = event.target.value;
          setText(value);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => go(value), DEBOUNCE_MS);
        }}
        className={`ps-9 ${lockedClass}`}
      />
    </form>
  );
}
