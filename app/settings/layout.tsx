// Minimal authenticated layout for the settings pages until the app shell arrives (stage 2.7):
// wordmark linking home, theme switch, sign out. Authentication is checked here before anything
// streams, so a guest gets a real redirect to /login; each page checks permissions itself.
import { cookies } from "next/headers";
import Link from "next/link";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";

import { signOutAction } from "@/core/auth/actions";
import { requireUser } from "@/core/auth/session";
import { ThemeSwitch } from "@/core/components/theme-switch";
import { Wordmark } from "@/core/components/wordmark";
import { THEME_COOKIE, parseTheme } from "@/core/preferences/theme";
import { Button } from "@/core/ui/button";

// Reads the session per request: navigations here block by design.
export const instant = false;

export default async function SettingsLayout({ children }: LayoutProps<"/settings">) {
  const [{ user }, store, t, locale, messages] = await Promise.all([
    requireUser(),
    cookies(),
    getTranslations(),
    getLocale(),
    getMessages(),
  ]);
  // The generic views' client texts (form, undo dialog, filters) and the custom fields page's
  // go only to these pages.
  const clientMessages = {
    common: messages.common,
    validation: messages.validation,
    views: messages.views,
    customFields: messages.customFields,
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
      {/* Below 768 px toasts sit at the bottom centre (design.md 13.4): the extra bottom space
          lets every action scroll clear of a visible toast (10 s with Undo). */}
      <main
        id="content"
        tabIndex={-1}
        className="flex min-w-0 flex-1 flex-col px-4 pt-6 pb-40 outline-none md:px-6 md:pb-6"
      >
        <NextIntlClientProvider locale={locale} messages={clientMessages}>
          {children}
        </NextIntlClientProvider>
      </main>
    </div>
  );
}
