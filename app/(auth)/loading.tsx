import { getTranslations } from "next-intl/server";

// Loading state of the sign-in pages (docs/design.md 12, DIRECTRICES 5.5): a skeleton shaped
// like their card. Pulses only without reduced motion (the global rule in globals.css).
// Protected pages have no loading boundary of their own yet, so a guest gets a real HTTP
// redirect to /login instead of a streamed page (the shell brings its own skeletons in 2.7).
export default async function Loading() {
  const t = await getTranslations("common");
  return (
    <div
      role="status"
      aria-busy="true"
      className="flex w-full animate-pulse flex-col gap-4 rounded-lg border border-border bg-card p-4 md:p-5"
    >
      <span className="sr-only">{t("loading")}</span>
      <div className="h-7 w-1/2 rounded-md bg-muted" />
      <div className="h-4 w-3/4 rounded-md bg-muted" />
      <div className="h-10 w-full rounded-md bg-muted md:h-9" />
      <div className="h-10 w-full rounded-md bg-muted md:h-9" />
      <div className="h-10 w-full rounded-md bg-muted md:h-9" />
    </div>
  );
}
