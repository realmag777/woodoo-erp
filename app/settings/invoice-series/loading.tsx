import { getTranslations } from "next-intl/server";

import { RecordSkeleton } from "@/core/views/states";

// Loading state of a Settings section (DIRECTRICES 5.5, docs/design.md 12).
export default async function Loading() {
  const t = await getTranslations("common");
  return <RecordSkeleton label={t("loading")} />;
}
