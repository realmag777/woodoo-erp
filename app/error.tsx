"use client";

// Error state (docs/design.md 12, DIRECTRICES 2.5, 5.5): no technical details, only a short
// reference the server log can be searched for.
import { AlertCircle } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { Button, buttonVariants } from "@/core/ui/button";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("common.errorPage");
  return (
    <main
      id="content"
      className="mx-auto flex w-full max-w-[400px] flex-1 flex-col items-center justify-center gap-3 px-4 py-12 text-center"
    >
      <AlertCircle aria-hidden="true" className="size-10 text-danger" />
      <h1 className="text-lg font-semibold">{t("title")}</h1>
      <p className="text-sm text-muted-foreground">{t("text")}</p>
      {error.digest ? (
        <p className="font-mono text-xs text-muted-foreground">
          {t("reference", { id: error.digest })}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-center gap-2 pt-2">
        <Button onClick={reset}>{t("retry")}</Button>
        <Link href="/" className={buttonVariants({ variant: "outline" })}>
          {t("home")}
        </Link>
      </div>
    </main>
  );
}
