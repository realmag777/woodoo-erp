// Users list (core.user, DIRECTRICES 1.6, docs/design.md 11.2): the generic list view of the
// model. Only roles with read on `core.user` (admin by default) see data; everyone else gets the
// permission-denied state.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/core/auth/session";
import { viewContext } from "@/core/views/format";
import { ListView } from "@/core/views/list/list-view";

import { getEngine } from "@/app/_server/engine";

export const instant = false;

const subject = "core.user";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("models.core_user.plural") };
}

export default async function UsersPage({ searchParams }: PageProps<"/settings/users">) {
  const [{ actor }, engine, context, params] = await Promise.all([
    requireUser(),
    getEngine(),
    viewContext(),
    searchParams,
  ]);
  return (
    <ListView
      engine={engine}
      actor={actor}
      subject={subject}
      searchParams={params}
      basePath="/settings/users"
      exportPath={`/api/models/${subject}/export`}
      context={context}
    />
  );
}
