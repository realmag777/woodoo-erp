// Language choice for guests (sign-in pages): one button per enabled language, each named in its
// own language ("español", "English", docs/design.md 10). A plain form posting to a server
// action, so it works before JavaScript loads. The shell's switch for signed-in users comes in 2.7.
import { Languages } from "lucide-react";

import { locales, type Locale } from "@/core/i18n/config";
import { setLocaleAction } from "@/core/preferences/actions";
import { Button } from "@/core/ui/button";

function ownName(locale: Locale): string {
  return new Intl.DisplayNames([locale], { type: "language" }).of(locale) ?? locale;
}

export function LanguageSwitch({ current, label }: { current: Locale; label: string }) {
  return (
    <form
      action={setLocaleAction}
      role="group"
      aria-label={label}
      className="flex items-center gap-1"
    >
      <Languages aria-hidden="true" className="size-4 text-muted-foreground" />
      {locales.map((locale) => (
        <Button
          key={locale}
          type="submit"
          name="locale"
          value={locale}
          lang={locale}
          variant="ghost"
          size="sm"
          aria-pressed={locale === current}
          className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
        >
          {ownName(locale)}
        </Button>
      ))}
    </form>
  );
}
