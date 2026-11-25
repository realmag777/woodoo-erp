// My profile (stage 2.6a): every signed-in person, whatever the role, changes their own display
// name and language here. The save goes through the record service's own-record path (operation
// kind profile_self: their row, those two fields, no write on core.user needed), is audited as
// the person and can be undone from the toast. Email and role are shown, not editable.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/core/auth/session";
import { SectionHeader } from "@/core/settings/components/section-header";
import { toClientField, viewContext } from "@/core/views/format";
import { FormView } from "@/core/views/record/form-view";

import { getEngine } from "@/app/_server/engine";
import { applyUndoAction, previewUndoAction } from "@/app/_server/record-actions";
import { saveOwnProfileAction } from "@/app/_server/settings-actions";

export const instant = false;

const subject = "core.user";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("settings.sections.profile.title") };
}

export default async function ProfilePage() {
  const [{ actor, user }, engine, context] = await Promise.all([
    requireUser(),
    getEngine(),
    viewContext(),
  ]);
  const { t } = context;
  const own = new Set(engine.models.require(subject).selfEdit?.fields ?? []);
  const fields = Object.fromEntries(
    engine.models
      .builtinFields(subject)
      .filter((field) => own.has(field.key))
      .map((field) => [field.key, toClientField(field, context)]),
  );
  const values = { display_name: user.displayName, locale: user.locale };

  return (
    <section className="flex max-w-[720px] flex-col gap-6">
      <SectionHeader
        title={t("settings.sections.profile.title")}
        description={t("settings.profile.description")}
      />
      <dl className="grid gap-x-6 gap-y-3 text-sm md:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="font-medium">{t("models.core_user.fields.email")}</dt>
          <dd className="truncate text-muted-foreground">{user.email}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="font-medium">{t("models.core_user.fields.role")}</dt>
          <dd className="text-muted-foreground">{t(`models.core_user.roles.${user.role}`)}</dd>
        </div>
      </dl>
      <FormView
        subject={subject}
        recordId={actor.userId}
        sections={[{ title: t("settings.profile.section"), rows: [["display_name", "locale"]] }]}
        fields={fields}
        values={values}
        displays={{}}
        context={{ locale: context.locale, timeZone: context.timeZone }}
        canEdit
        save={saveOwnProfileAction}
        previewUndo={previewUndoAction}
        applyUndo={applyUndoAction}
      />
    </section>
  );
}
