// Authenticated layout of the Settings pages until the app shell arrives (stage 2.7): wordmark
// linking home, theme switch, sign out, and the Settings navigation built from the slot
// `settings.sections` (docs/design.md 11.8) — a 220 px side navigation from 768 px; below it,
// /settings lists the sections and each section page has a back link.
//
// HTTP status: proxy.ts answers a guest's request for /settings/* with a real 307 redirect to
// /login, and a record URL whose id is not a uuid with a real 404, before anything streams.
// requireUser() here stays the authoritative check (an ended session — a deactivated user's
// included —, an inactive user); what it catches after the proxy, and a well-formed id of a
// record that does not exist, are answered inside the streamed page (redirect / not-found UI with
// noindex, status 200): with Cache Components a request-time check in a page runs after the
// shell has been sent.
import { cookies } from "next/headers";
import Link from "next/link";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";

import { signOutAction } from "@/core/auth/actions";
import { requireUser } from "@/core/auth/session";
import { ThemeSwitch } from "@/core/components/theme-switch";
import { Wordmark } from "@/core/components/wordmark";
import { THEME_COOKIE, parseTheme } from "@/core/preferences/theme";
import { SettingsBackLink } from "@/core/settings/components/back-link";
import { Button } from "@/core/ui/button";
import { SlotOutlet } from "@/core/views/slot-outlet";

import { getEngine } from "@/app/_server/engine";

// Reads the session per request: navigations here block by design.
export const instant = false;

export default async function SettingsLayout({ children }: LayoutProps<"/settings">) {
  const [{ user, actor }, store, t, locale, messages, engine] = await Promise.all([
    requireUser(),
    cookies(),
    getTranslations(),
    getLocale(),
    getMessages(),
    getEngine(),
  ]);
  // The generic views' client texts (form, undo dialog, filters), the custom fields page's, the
  // Settings sections' and user administration's go only to these pages.
  const clientMessages = {
    common: messages.common,
    validation: messages.validation,
    views: messages.views,
    customFields: messages.customFields,
    settings: messages.settings,
    users: messages.users,
  };
  const theme = parseTheme(store.get(THEME_COOKIE)?.value);

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-card px-4 py-2 md:px-6">
        <Link
          href="/"
          aria-label={t("views.shell.home")}
          className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Wordmark name={t("common.appName")} />
        </Link>
        <div className="ms-auto flex flex-wrap items-center gap-2">
          <span className="hidden text-sm text-muted-foreground sm:inline">{user.displayName}</span>
          <ThemeSwitch current={theme} />
          <form action={signOutAction}>
            <Button type="submit" variant="outline" size="sm">
              {t("auth.home.signOut")}
            </Button>
          </form>
        </div>
      </header>
      {/* Toasts sit at the bottom centre below 768 px and bottom right from 768 px (design.md
          13.4): the extra bottom space lets every action scroll clear of a visible toast (10 s
          with Undo), also the right-aligned row actions next to the side navigation. */}
      <div className="flex min-w-0 flex-1 flex-col px-4 pt-6 pb-40 md:flex-row md:gap-8 md:px-6">
        <nav
          aria-label={t("settings.nav.label")}
          className="hidden md:block md:w-[220px] md:shrink-0"
        >
          <ul className="flex flex-col gap-0.5">
            <SlotOutlet
              engine={engine}
              actor={actor}
              slot="settings.sections"
              props={{ variant: "nav" }}
            />
          </ul>
        </nav>
        <main id="content" tabIndex={-1} className="flex min-w-0 flex-1 flex-col outline-none">
          <NextIntlClientProvider locale={locale} messages={clientMessages}>
            <SettingsBackLink label={t("settings.nav.back")} />
            {children}
          </NextIntlClientProvider>
        </main>
      </div>
    </div>
  );
}
