import { CSPProvider } from "@base-ui/react/csp-provider";
import type { Metadata } from "next";
import localFont from "next/font/local";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";

import { cn } from "@/core/lib/utils";
import { DENSITY_COOKIE, parseDensity } from "@/core/preferences/density";
import { THEME_COOKIE, parseTheme } from "@/core/preferences/theme";
import { Toaster } from "@/core/ui/toast";

import "./globals.css";

// Inter, vendored with its licence in app/fonts (docs/design.md 7): no download at build time.
// Latin is preloaded; latin-ext is a fallback family, fetched only when a glyph needs it.
const inter = localFont({
  src: "./fonts/inter-latin-wght-normal.woff2",
  weight: "100 900",
  display: "swap",
  variable: "--font-inter",
});
const interExt = localFont({
  src: "./fonts/inter-latin-ext-wght-normal.woff2",
  weight: "100 900",
  display: "swap",
  variable: "--font-inter-ext",
  preload: false,
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return {
    title: { default: t("home.title"), template: `%s · ${t("common.appName")}` },
    description: t("meta.description"),
  };
}

// Every page renders per request, with no prerendered shell: the CSP nonce from proxy.ts
// exists only at request time, and prerendered HTML would carry scripts without it, which
// the browser then blocks (DIRECTRICES 14.7).
export const instant = false;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  await connection();
  const [locale, messages, store, t] = await Promise.all([
    getLocale(),
    getMessages(),
    cookies(),
    getTranslations("common"),
  ]);
  const theme = parseTheme(store.get(THEME_COOKIE)?.value);
  // List density (docs/design.md 8.3): server-rendered like the theme, so no flash.
  const density = parseDensity(store.get(DENSITY_COOKIE)?.value);
  // Client components only get the namespaces they use.
  const clientMessages = {
    common: messages.common,
    auth: messages.auth,
    validation: messages.validation,
  };

  return (
    <html
      lang={locale}
      data-theme={theme}
      data-density={density}
      className={cn(inter.variable, interExt.variable, "h-full antialiased")}
    >
      <body className="flex min-h-full flex-col">
        {/* First focusable element of every page (docs/design.md 11.1). */}
        <a
          href="#content"
          className="sr-only rounded-md bg-card px-3 py-2 text-sm font-medium focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-70"
        >
          {t("skipToContent")}
        </a>
        {/* Base UI renders no inline <style> (CSP, docs/design.md 4.2). */}
        <CSPProvider disableStyleElements>
          <NextIntlClientProvider locale={locale} messages={clientMessages}>
            <Toaster closeLabel={t("close")}>{children}</Toaster>
          </NextIntlClientProvider>
        </CSPProvider>
      </body>
    </html>
  );
}
