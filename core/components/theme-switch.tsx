"use client";

// Theme choice (docs/design.md 6.6): light, dark, system. The server action stores the cookie and
// the page re-renders with the new data-theme; setting it here first makes the change instant.
import { Monitor, Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";

import { setThemeAction } from "@/core/preferences/actions";
import { themes, type Theme } from "@/core/preferences/theme";
import { Button } from "@/core/ui/button";

const icons: Record<Theme, typeof Sun> = { light: Sun, dark: Moon, system: Monitor };

export function ThemeSwitch({ current }: { current: Theme }) {
  const t = useTranslations("common.theme");

  async function choose(formData: FormData) {
    const theme = formData.get("theme");
    if (typeof theme === "string") document.documentElement.dataset.theme = theme;
    await setThemeAction(formData);
  }

  return (
    <form action={choose} role="group" aria-label={t("label")} className="flex items-center gap-1">
      {themes.map((theme) => {
        const Icon = icons[theme];
        return (
          <Button
            key={theme}
            type="submit"
            name="theme"
            value={theme}
            variant="ghost"
            size="icon"
            aria-label={t(theme)}
            title={t(theme)}
            aria-pressed={theme === current}
            className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
          >
            <Icon aria-hidden="true" />
          </Button>
        );
      })}
    </form>
  );
}
