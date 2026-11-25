import { getTranslations } from "next-intl/server";

import { PageSkeleton } from "@/core/views/states";

// Loading state inside the app shell (DIRECTRICES 5.5, docs/design.md 12): the shell stays, the
// content area shows a skeleton of a page header and its content.
export default async function Loading() {
  const t = await getTranslations("common");
  return <PageSkeleton label={t("loading")} />;
}
