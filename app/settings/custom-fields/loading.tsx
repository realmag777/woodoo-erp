import { getTranslations } from "next-intl/server";

import { ListSkeleton } from "@/core/views/states";

// Loading state of the custom fields page (DIRECTRICES 5.5, docs/design.md 12).
export default async function Loading() {
  const t = await getTranslations("common");
  return <ListSkeleton label={t("loading")} />;
}
