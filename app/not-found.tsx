import { SearchX } from "lucide-react";
import { getTranslations } from "next-intl/server";

// Replaces the framework's default 404, whose inline <style> has no CSP nonce and is
// blocked in production (DIRECTRICES 14.7).
export default async function NotFound() {
  const t = await getTranslations("notFound");

  return (
    <main
      id="content"
      className="mx-auto flex w-full max-w-[400px] flex-1 flex-col items-center justify-center gap-2 px-4 py-12 text-center"
    >
      <SearchX aria-hidden="true" className="size-10 text-muted-foreground" />
      <h1 className="text-2xl font-semibold tracking-[-0.01em]">{t("title")}</h1>
      <p className="text-sm text-muted-foreground">{t("text")}</p>
    </main>
  );
}
