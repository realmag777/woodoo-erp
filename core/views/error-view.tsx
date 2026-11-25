"use client";

// Error state (docs/design.md 12, DIRECTRICES 2.5, 5.5): no technical details, only a short
// reference the server log can be searched for, "Try again" and a way to the dashboard. Rendered
// by the error boundaries: as the page's <main> outside the shell, as content inside it.
import { AlertCircle } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { cn } from "@/core/lib/utils";
import { Button, buttonVariants } from "@/core/ui/button";

export function ErrorView({
  digest,
  reset,
  landmark = false,
}: {
  digest?: string | undefined;
  reset: () => void;
  /** True outside the shell: the view is the page's <main>. */
  landmark?: boolean;
}) {
  const t = useTranslations("common.errorPage");
  const Root = landmark ? "main" : "div";
  return (
    <Root
      {...(landmark ? { id: "content" } : { role: "alert" })}
      className={cn(
        "mx-auto flex w-full max-w-[400px] flex-1 flex-col items-center gap-3 px-4 py-12 text-center",
        landmark && "justify-center",
      )}
    >
      <AlertCircle aria-hidden="true" className="size-10 text-danger" />
      <h1 className="text-lg font-semibold">{t("title")}</h1>
      <p className="text-sm text-muted-foreground">{t("text")}</p>
      {digest ? (
        <p className="font-mono text-xs text-muted-foreground">{t("reference", { id: digest })}</p>
      ) : null}
      <div className="flex flex-wrap justify-center gap-2 pt-2">
        <Button onClick={reset}>{t("retry")}</Button>
        <Link href="/" className={buttonVariants({ variant: "outline" })}>
          {t("home")}
        </Link>
      </div>
    </Root>
  );
}
