"use client";

// Theme and language choices of the shell, shared by the top bar menus, the user menu and the
// command palette (docs/design.md 6.6, DIRECTRICES 4.3). The theme shows at once (data-theme on
// <html>) and the cookie keeps it for the server's next render; the language is saved (the
// profile, through the server action) and the page re-renders in it.
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import type { Locale } from "@/core/i18n/config";
import { setThemeAction } from "@/core/preferences/actions";
import type { Theme } from "@/core/preferences/theme";
import { toast } from "@/core/ui/toast";

import { useShell } from "./shell-context";

export function useThemeChoice(): (theme: Theme) => void {
  const { setTheme } = useShell();
  return React.useCallback(
    (theme: Theme) => {
      document.documentElement.dataset.theme = theme;
      setTheme(theme);
      const data = new FormData();
      data.set("theme", theme);
      void setThemeAction(data);
    },
    [setTheme],
  );
}

export function useLanguageChoice(): {
  choose: (locale: Locale) => void;
  pending: boolean;
} {
  const router = useRouter();
  const { actions } = useShell();
  const t = useTranslations("shell.language");
  const [pending, startTransition] = React.useTransition();
  const choose = React.useCallback(
    (locale: Locale) => {
      startTransition(async () => {
        const result = await actions.setLanguage(locale);
        if (result.status === "saved") {
          router.refresh();
        } else {
          toast.add({ title: t("failed"), type: "error", priority: "high", timeout: 0 });
        }
      });
    },
    [router, t, actions],
  );
  return { choose, pending };
}
