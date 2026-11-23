import type { Metadata } from "next";

import { defaultLocale, getMessages } from "@/messages";

import "./globals.css";

const messages = getMessages(defaultLocale);

export const metadata: Metadata = {
  title: messages.home.title,
  description: messages.meta.description,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang={defaultLocale} className="h-full antialiased">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
