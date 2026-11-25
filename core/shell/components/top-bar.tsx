"use client";

// The top bar (docs/design.md 8.2, 11.1): 52 px below 1024 px (menu button, page name, search,
// bell, user menu with language and theme), 56 px from 1024 px (breadcrumbs, the search field
// that opens the palette with its Ctrl K hint, language, theme, bell, user menu). The bell is a
// placeholder until mentions arrive (2.8).
import { Bell, Menu as MenuIcon, Search } from "lucide-react";
import { useTranslations } from "next-intl";

import type { Locale } from "@/core/i18n/config";
import { Button } from "@/core/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/core/ui/popover";
import { Tooltip } from "@/core/ui/tooltip";

import type { CrumbLabels } from "../breadcrumbs";

import { Breadcrumbs } from "./breadcrumbs";
import { LanguageMenu, ThemeMenu } from "./preference-menus";
import { useShell } from "./shell-context";
import { useApplePlatform } from "./use-media-query";
import { UserMenu } from "./user-menu";

function NotificationsBell() {
  const t = useTranslations("shell.notifications");
  return (
    <Popover>
      <Tooltip label={t("label")}>
        <PopoverTrigger render={<Button variant="ghost" size="icon" aria-label={t("label")} />}>
          <Bell aria-hidden="true" />
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" className="w-[360px]">
        <PopoverTitle>{t("title")}</PopoverTitle>
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      </PopoverContent>
    </Popover>
  );
}

export function TopBar({
  crumbs,
  user,
  locale,
}: {
  crumbs: CrumbLabels;
  user: { name: string; role: string };
  locale: Locale;
}) {
  const t = useTranslations("shell");
  const { setPaletteOpen, setDrawerOpen } = useShell();
  const apple = useApplePlatform();
  return (
    <header className="sticky top-0 z-30 flex h-13 shrink-0 items-center gap-2 border-b border-border bg-card px-2 md:px-4 lg:h-14 lg:px-6">
      <Button
        variant="ghost"
        size="icon"
        className="lg:hidden"
        aria-label={t("nav.open")}
        onClick={() => setDrawerOpen(true)}
      >
        <MenuIcon aria-hidden="true" />
      </Button>
      <div className="flex min-w-0 flex-1 items-center">
        <Breadcrumbs labels={crumbs} label={t("breadcrumbs")} />
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Tooltip label={t("search.open")}>
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label={t("search.open")}
            aria-keyshortcuts="Control+K Meta+K"
            onClick={() => setPaletteOpen(true)}
          >
            <Search aria-hidden="true" />
          </Button>
        </Tooltip>
        <Button
          variant="outline"
          className="hidden w-64 justify-between text-muted-foreground lg:inline-flex xl:w-72"
          aria-keyshortcuts="Control+K Meta+K"
          onClick={() => setPaletteOpen(true)}
        >
          <span className="flex items-center gap-2">
            <Search aria-hidden="true" />
            {t("search.label")}
          </span>
          <kbd className="min-w-12 rounded-sm border border-border bg-muted px-1.5 text-center font-sans text-xs">
            {apple ? t("search.shortcutApple") : t("search.shortcut")}
          </kbd>
        </Button>
        <div className="hidden items-center gap-1 lg:flex">
          <LanguageMenu current={locale} />
          <ThemeMenu />
        </div>
        <NotificationsBell />
        <UserMenu name={user.name} role={user.role} locale={locale} />
      </div>
    </header>
  );
}
