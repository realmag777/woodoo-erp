import { SearchX } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { buttonVariants } from "@/core/ui/button";

// The 404 of addresses no route serves (and of malformed record URLs, rewritten by proxy.ts),
// outside the app shell; app/(app)/not-found.tsx is the one inside it. Replaces the framework's
// default 404, whose inline <style> has no CSP nonce and is blocked in production (DIRECTRICES
// 14.7).
export default async function NotFound() {
  const t = await getTranslations();

  return (
    <main
      id="content"
      className="mx-auto flex w-full max-w-[400px] flex-1 flex-col items-center justify-center gap-2 px-4 py-12 text-center"
    >
      <SearchX aria-hidden="true" className="size-10 text-muted-foreground" />
      <h1 className="text-2xl font-semibold tracking-[-0.01em]">{t("notFound.title")}</h1>
      <p className="text-sm text-muted-foreground">{t("notFound.text")}</p>
      <Link href="/" className={`${buttonVariants({ variant: "outline" })} mt-2`}>
        {t("common.errorPage.home")}
      </Link>
    </main>
  );
}
