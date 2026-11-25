"use client";

// Language and theme menus of the top bar from 1024 px (docs/design.md 6.6, 10, 11.1), and the
// same two choices as groups for the user menu below 1024 px. Each language is named in its own
// language; the current choice is a checked radio item.
import { Languages, Monitor, Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";

import { isLocale, locales, type Locale } from "@/core/i18n/config";
import { ownLanguageName } from "@/core/i18n/names";
import { isTheme, themes, type Theme } from "@/core/preferences/theme";
import { Button } from "@/core/ui/button";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@/core/ui/menu";
import { Tooltip } from "@/core/ui/tooltip";

import { useShell } from "./shell-context";
import { useLanguageChoice, useThemeChoice } from "./use-preferences";

export const themeIcons: Record<Theme, typeof Sun> = { light: Sun, dark: Moon, system: Monitor };

/** The language radio items (top bar menu, user menu). */
export function LanguageItems({ current }: { current: Locale }) {
  const { choose } = useLanguageChoice();
  return (
    <MenuRadioGroup
      value={current}
      onValueChange={(value: unknown) => {
        if (isLocale(value) && value !== current) choose(value);
      }}
    >
      {locales.map((locale) => (
        <MenuRadioItem key={locale} value={locale} lang={locale}>
          {ownLanguageName(locale)}
        </MenuRadioItem>
      ))}
    </MenuRadioGroup>
  );
}

/** The theme radio items (top bar menu, user menu). */
export function ThemeItems() {
  const t = useTranslations("common.theme");
  const { theme } = useShell();
  const choose = useThemeChoice();
  return (
    <MenuRadioGroup
      value={theme}
      onValueChange={(value: unknown) => {
        if (isTheme(value)) choose(value);
      }}
    >
      {themes.map((option) => {
        const Icon = themeIcons[option];
        return (
          <MenuRadioItem key={option} value={option}>
            <Icon aria-hidden="true" />
            {t(option)}
          </MenuRadioItem>
        );
      })}
    </MenuRadioGroup>
  );
}

export function LanguageMenu({ current }: { current: Locale }) {
  const t = useTranslations("common");
  return (
    <Menu>
      <Tooltip label={t("language")}>
        <MenuTrigger render={<Button variant="ghost" size="icon" aria-label={t("language")} />}>
          <Languages aria-hidden="true" />
        </MenuTrigger>
      </Tooltip>
      <MenuContent>
        <MenuGroup>
          <MenuGroupLabel>{t("language")}</MenuGroupLabel>
          <LanguageItems current={current} />
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}

export function ThemeMenu() {
  const t = useTranslations("common.theme");
  const { theme } = useShell();
  const Icon = themeIcons[theme];
  return (
    <Menu>
      <Tooltip label={t("label")}>
        <MenuTrigger render={<Button variant="ghost" size="icon" aria-label={t("label")} />}>
          <Icon aria-hidden="true" />
        </MenuTrigger>
      </Tooltip>
      <MenuContent>
        <MenuGroup>
          <MenuGroupLabel>{t("label")}</MenuGroupLabel>
          <ThemeItems />
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}
