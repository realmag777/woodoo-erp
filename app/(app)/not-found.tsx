import { SearchX } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { buttonVariants } from "@/core/ui/button";

// Not found inside the app shell (DIRECTRICES 5.5, docs/design.md 12): a record or page that does
// not exist (or that the person may not see — the same answer) keeps the menu and top bar.
export default async function AppNotFound() {
  const t = await getTranslations();
  return (
    <div className="mx-auto flex w-full max-w-[400px] flex-1 flex-col items-center justify-center gap-2 py-12 text-center">
      <SearchX aria-hidden="true" className="size-10 text-muted-foreground" />
      <h1 className="text-2xl font-semibold tracking-[-0.01em]">{t("notFound.title")}</h1>
      <p className="text-sm text-muted-foreground">{t("notFound.text")}</p>
      <Link href="/" className={`${buttonVariants({ variant: "outline" })} mt-2`}>
        {t("shell.notFound.home")}
      </Link>
    </div>
  );
}
