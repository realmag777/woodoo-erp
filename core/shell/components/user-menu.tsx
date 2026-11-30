"use client";

// The user menu (docs/design.md 11.1): avatar with initials, name and role; My profile, My access
// keys (the MCP keys page, stage 7a), and Sign out. Below 1024 px it also holds the
// language and theme choices that the top bar shows as their own menus from 1024 px. Last, the build
// it runs (the commit next.config.ts baked in), so everyone can tell which version they are on.
import { KeyRound, LogOut, User } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import * as React from "react";

import { signOutAction } from "@/core/auth/actions";
import type { Locale } from "@/core/i18n/config";
import { confirmLeave } from "@/core/ui/leave-guard";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuLinkItem,
  MenuSeparator,
  MenuTrigger,
} from "@/core/ui/menu";

import { initialsOf } from "../initials";

import { LanguageItems, ThemeItems } from "./preference-menus";
import { SHELL_DESKTOP, useMediaQuery } from "./use-media-query";

// Replaced by next.config.ts `env` at build time; empty where git and Vercel name no commit.
const buildCommit = process.env.WOODOO_BUILD_COMMIT ?? "";
const buildDirty = process.env.WOODOO_BUILD_DIRTY === "1";

export function UserMenu({ name, role, locale }: { name: string; role: string; locale: Locale }) {
  const t = useTranslations();
  const [signingOut, startSignOut] = React.useTransition();
  // From 1024 px the top bar has its own language and theme menus.
  const desktop = useMediaQuery(SHELL_DESKTOP);
  return (
    <Menu>
      <MenuTrigger
        aria-label={t("shell.user.open", { name })}
        className="flex size-10 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:size-9"
      >
        <span
          aria-hidden="true"
          className="flex size-8 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
        >
          {initialsOf(name)}
        </span>
      </MenuTrigger>
      <MenuContent className="w-64">
        <div className="flex flex-col px-2 py-2">
          <span className="truncate text-sm font-medium">{name}</span>
          <span className="truncate text-xs text-muted-foreground">{role}</span>
        </div>
        <MenuSeparator />
        <MenuLinkItem closeOnClick render={<Link href="/settings/profile" />}>
          <User aria-hidden="true" />
          {t("shell.user.profile")}
        </MenuLinkItem>
        <MenuLinkItem closeOnClick render={<Link href="/settings/access-keys?type=mcp" />}>
          <KeyRound aria-hidden="true" />
          {t("shell.user.accessKeys")}
        </MenuLinkItem>
        {desktop ? null : (
          <>
            <MenuSeparator />
            <MenuGroup>
              <MenuGroupLabel>{t("common.language")}</MenuGroupLabel>
              <LanguageItems current={locale} />
            </MenuGroup>
            <MenuSeparator />
            <MenuGroup>
              <MenuGroupLabel>{t("common.theme.label")}</MenuGroupLabel>
              <ThemeItems />
            </MenuGroup>
          </>
        )}
        <MenuSeparator />
        <MenuItem
          disabled={signingOut}
          // Unsaved work on the page (core/ui/leave-guard.ts): asked about first.
          onClick={() => confirmLeave(() => startSignOut(async () => signOutAction()))}
        >
          <LogOut aria-hidden="true" />
          {t("shell.user.signOut")}
        </MenuItem>
        {buildCommit ? (
          <>
            <MenuSeparator />
            <p className="px-2 py-1.5 text-xs text-muted-foreground" data-testid="build-version">
              {t(buildDirty ? "shell.user.versionDirty" : "shell.user.version", {
                commit: buildCommit,
              })}
            </p>
          </>
        ) : null}
      </MenuContent>
    </Menu>
  );
}
