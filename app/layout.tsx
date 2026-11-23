import type { Metadata } from "next";
import { connection } from "next/server";

import { defaultLocale, getMessages } from "@/messages";

import "./globals.css";

const messages = getMessages(defaultLocale);

export const metadata: Metadata = {
  title: messages.home.title,
  description: messages.meta.description,
};

// Every page renders per request, with no prerendered shell: the CSP nonce from proxy.ts
// exists only at request time, and prerendered HTML would carry scripts without it, which
// the browser then blocks (DIRECTRICES 14.7).
export const instant = false;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  await connection();
  return (
    <html lang={defaultLocale} className="h-full antialiased">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
