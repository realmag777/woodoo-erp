"use client";

// A relative time ("hace 5 min") that keeps itself current, with the exact time as its tooltip
// and accessible description (docs/design.md 11.1, 11.3). The server's text may be a minute off
// the browser's clock: the browser corrects it after hydration.
import { useLocale } from "next-intl";
import * as React from "react";

import { defaultTimeZone, intlLocales, isLocale } from "@/core/i18n/config";
import { Tooltip } from "@/core/ui/tooltip";

import { refreshDelay, relativeTime } from "../relative-time";

/** The relative time as plain text inside another control (no tooltip, not focusable). */
export function RelativeTimeText({ at }: { at: string }) {
  const locale = useLocale();
  const intl = isLocale(locale) ? intlLocales[locale] : locale;
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const timer = window.setTimeout(() => setNow(new Date()), refreshDelay(at, now));
    return () => window.clearTimeout(timer);
  }, [at, now]);
  return (
    <time dateTime={at} suppressHydrationWarning className="text-xs text-muted-foreground">
      {relativeTime(at, now, intl, defaultTimeZone)}
    </time>
  );
}

export function RelativeTime({ at, exact }: { at: string; exact: string }) {
  const locale = useLocale();
  const intl = isLocale(locale) ? intlLocales[locale] : locale;
  const [now, setNow] = React.useState(() => new Date());

  React.useEffect(() => {
    const timer = window.setTimeout(() => setNow(new Date()), refreshDelay(at, now));
    return () => window.clearTimeout(timer);
  }, [at, now]);

  return (
    <Tooltip label={exact}>
      <time
        dateTime={at}
        tabIndex={0}
        suppressHydrationWarning
        className="rounded-sm text-xs text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {relativeTime(at, now, intl, defaultTimeZone)}
        <span className="sr-only"> ({exact})</span>
      </time>
    </Tooltip>
  );
}
