// Users list (core.user, DIRECTRICES 1.6, docs/design.md 11.2, 11.8): the generic list view of the
// model. Only roles with read on `core.user` (admin by default) see data; everyone else gets the
// permission-denied state. Whoever administers users (the `users` capability and write on
// core.user) also gets "Create user" — there is no sign-up — and the reminder that this right is
// admin-equivalent.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/core/auth/session";
import { locales } from "@/core/i18n/config";
import { roles } from "@/core/permissions/types";
import { systemDefaultLanguage } from "@/core/settings/language";
import { Alert } from "@/core/ui/alert";
import { CreateUserDialog } from "@/core/users/components/create-user-dialog";
import { canManageUsers } from "@/core/users/service";
import { viewContext } from "@/core/views/format";
import { ListView } from "@/core/views/list/list-view";

import { getEngine } from "@/app/_server/engine";
import { createUserAction } from "@/app/_server/users-actions";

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
  const { t } = context;
  const manage = await canManageUsers(actor);
  const defaultLanguage = manage ? ((await systemDefaultLanguage()) ?? "es") : "es";
  return (
    <ListView
      engine={engine}
      actor={actor}
      subject={subject}
      searchParams={params}
      basePath="/settings/users"
      exportPath={`/api/models/${subject}/export`}
      context={context}
      actions={
        manage ? (
          <CreateUserDialog
            create={createUserAction}
            roles={roles.map((role) => ({
              value: role,
              label: t(`models.core_user.roles.${role}`),
            }))}
            languages={locales.map((locale) => ({
              value: locale,
              label: t(`models.core_user.locales.${locale}`),
            }))}
            defaultLanguage={defaultLanguage}
          />
        ) : null
      }
      notice={manage ? <Alert variant="warning">{t("users.adminNote")}</Alert> : null}
    />
  );
}
