import { getTranslations } from "next-intl/server";

import { PageSkeleton } from "@/core/views/states";

// Loading state of a module's page (DIRECTRICES 5.5, docs/design.md 12): list, record or form.
export default async function Loading() {
  const t = await getTranslations("common");
  return <PageSkeleton label={t("loading")} />;
}
