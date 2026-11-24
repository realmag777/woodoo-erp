// Sign-in and password pages (docs/design.md 11.9): centred 400 px column, wordmark above,
// language and theme in the corner, no sidebar. Full width minus 32 px on mobile.
import { cookies } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";

import { LanguageSwitch } from "@/core/components/language-switch";
import { ThemeSwitch } from "@/core/components/theme-switch";
import { Wordmark } from "@/core/components/wordmark";
import { THEME_COOKIE, parseTheme } from "@/core/preferences/theme";

// Reads the session and the URL per request: navigations here block by design (auth pages).
export const instant = false;

export default async function AuthLayout({ children }: LayoutProps<"/">) {
  const [locale, store, t] = await Promise.all([getLocale(), cookies(), getTranslations("common")]);
  const theme = parseTheme(store.get(THEME_COOKIE)?.value);

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2 px-4 pt-4 md:px-6">
        <LanguageSwitch current={locale} label={t("language")} />
        <ThemeSwitch current={theme} />
      </header>
      <main
        id="content"
        tabIndex={-1}
        className="flex flex-1 flex-col items-center px-4 pt-8 pb-12 outline-none md:justify-center md:pt-0"
      >
        <div className="flex w-full max-w-[400px] flex-col gap-6">
          <Wordmark name={t("appName")} />
          {children}
        </div>
      </main>
    </div>
  );
}
