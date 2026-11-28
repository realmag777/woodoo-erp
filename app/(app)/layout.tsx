// The app shell of every signed-in page (docs/design.md 11.1, DIRECTRICES 1.5, 5.3): the sidebar
// (from 1024 px) and the drawer (below) built from the slot `app.menu` — only enabled modules'
// entries and only those the person may open —, the top bar (breadcrumbs, search, language,
// theme, notifications, user menu) and the command palette with the commands of the filter
// `palette.commands`. Theme and sidebar width come from their cookies, so the first paint is
// already right (no inline script, docs/design.md 6.6).
//
// HTTP status: proxy.ts answers a guest's request for these pages with a real 307 to /login and a
// malformed record URL with a real 404 before anything streams (core/auth/proxy-routes.ts);
// requireUser() here stays the authoritative check.
import { cookies, headers } from "next/headers";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import type * as React from "react";

import { requireUser } from "@/core/auth/session";
import { moduleNamespaces } from "@/core/i18n/module-messages";
import { resolvePaletteCommands } from "@/core/palette/commands";
import { can } from "@/core/permissions/can";
import { SIDEBAR_COOKIE, parseSidebar } from "@/core/preferences/sidebar";
import { THEME_COOKIE, parseTheme } from "@/core/preferences/theme";
import { coreSettingsSections } from "@/core/settings/sections";
import { visibleCrumbLabels } from "@/core/shell/breadcrumbs";
import { CommandPalette } from "@/core/shell/components/command-palette";
import { MobileNav } from "@/core/shell/components/mobile-nav";
import { ShellProvider, type ShellMenuItem } from "@/core/shell/components/shell-context";
import { Sidebar } from "@/core/shell/components/sidebar";
import { TopBar } from "@/core/shell/components/top-bar";
import { menuItemsOf } from "@/core/shell/menu";
import { TooltipProvider } from "@/core/ui/tooltip";
import { componentOf } from "@/core/views/slot-outlet";
import { cspNonce, EARLY_SHORTCUT_PATH } from "@/core/shell/early-shortcut";
import { modules } from "@/modules";

import { getEngine } from "@/app/_server/engine";
import { searchPaletteAction, setLanguageAction } from "@/app/_server/shell-actions";
import {
  markNotificationsReadAction,
  notificationsListAction,
  notificationsSummaryAction,
  openNotificationAction,
} from "@/app/_server/timeline-actions";

// Reads the session per request: navigations here block by design.
export const instant = false;

const shellActions = {
  setLanguage: setLanguageAction,
  searchRecords: searchPaletteAction,
  notificationsSummary: notificationsSummaryAction,
  notificationsList: notificationsListAction,
  markNotificationsRead: markNotificationsReadAction,
  openNotification: openNotificationAction,
};

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const [{ user, actor }, engine, store, requestHeaders, t, locale, messages] = await Promise.all([
    requireUser(),
    getEngine(),
    cookies(),
    headers(),
    getTranslations(),
    getLocale(),
    getMessages(),
  ]);
  // Keys come from slot entries, commands and model definitions (checked in every language by
  // tests/i18n), so they are not literal types here.
  const translate = (key: string, params?: Readonly<Record<string, string>>) =>
    t(key as never, params as never);

  const entries = await engine.modules.slots.getSlotEntries("app.menu", actor);
  const items = menuItemsOf(entries);
  const icons = await Promise.all(items.map((item) => componentOf({ component: item.icon })));
  const menu: ShellMenuItem[] = items.map((item, index) => {
    const Icon = icons[index] as React.ComponentType<{
      className?: string;
      "aria-hidden"?: "true";
    }>;
    return {
      id: item.id,
      href: item.href,
      label: translate(item.label),
      section: item.section,
      icon: <Icon aria-hidden="true" />,
    };
  });

  const commands = await resolvePaletteCommands(
    {
      hooks: engine.modules.hooks,
      can: (who, permission) => can(who, permission.subject, permission.level),
      translate,
    },
    actor,
  );

  // Labels of known paths for the breadcrumbs, only those the person may open: menu entries,
  // Settings sections, record pages of models they may read (of enabled modules).
  const crumbs = await visibleCrumbLabels({
    menu,
    sections: coreSettingsSections,
    models: engine.models.all().filter((model) => engine.isAvailable(model.subject)),
    can: (permission) => can(actor, permission.subject, permission.level),
    translate,
  });

  // Client texts of the shell and of the pages inside it (forms, undo dialog, filters, Settings,
  // the audit drawer), and every module's catalog under its id.
  const clientMessages = {
    common: messages.common,
    validation: messages.validation,
    views: messages.views,
    customFields: messages.customFields,
    settings: messages.settings,
    users: messages.users,
    shell: messages.shell,
    audit: messages.audit,
    timeline: messages.timeline,
    keys: messages.keys,
    webhooks: messages.webhooks,
    ...moduleNamespaces(messages, modules),
  };
  const appName = t("common.appName");

  return (
    <NextIntlClientProvider locale={locale} messages={clientMessages}>
      {/* Keeps a Ctrl/Cmd+K pressed before the shell hydrates (core/shell/early-shortcut.ts): an
          async script with the request's CSP nonce, hoisted into <head> by React. */}
      <script
        async
        src={EARLY_SHORTCUT_PATH}
        nonce={cspNonce(requestHeaders.get("content-security-policy")) ?? undefined}
      />
      <ShellProvider theme={parseTheme(store.get(THEME_COOKIE)?.value)} actions={shellActions}>
        <TooltipProvider>
          <div className="flex min-h-dvh w-full">
            <Sidebar
              items={menu}
              initial={parseSidebar(store.get(SIDEBAR_COOKIE)?.value)}
              appName={appName}
            />
            <div className="flex min-w-0 flex-1 flex-col">
              <TopBar
                crumbs={crumbs}
                user={{ name: user.displayName, role: t(`models.core_user.roles.${user.role}`) }}
                locale={locale}
              />
              <main
                id="content"
                tabIndex={-1}
                className="flex min-w-0 flex-1 flex-col px-4 pt-6 pb-40 outline-none md:px-6"
              >
                {children}
              </main>
            </div>
          </div>
          <MobileNav items={menu} appName={appName} closeLabel={t("common.close")} />
          <CommandPalette menu={menu} commands={commands} />
        </TooltipProvider>
      </ShellProvider>
    </NextIntlClientProvider>
  );
}
