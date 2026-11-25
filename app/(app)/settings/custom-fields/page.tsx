// Custom fields (DIRECTRICES 11, docs/design.md 11.8): per model the person may manage
// (`custom_fields` and write on the model), add / edit / reorder / archive / restore fields, and
// for the admin a hard delete. Everyone else gets the permission-denied state.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/core/auth/session";
import { CustomFieldsManager } from "@/core/custom-fields/components/manager";
import { customFieldsPageData } from "@/core/custom-fields/view";
import { viewContext } from "@/core/views/format";
import { PermissionDenied } from "@/core/views/states";

import {
  applyCustomFieldAction,
  previewCustomFieldAction,
} from "@/app/_server/custom-field-actions";
import { getEngine } from "@/app/_server/engine";
import { applyUndoAction, previewUndoAction } from "@/app/_server/record-actions";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("customFields.title") };
}

export default async function CustomFieldsPage({
  searchParams,
}: PageProps<"/settings/custom-fields">) {
  const [{ actor }, engine, context, params] = await Promise.all([
    requireUser(),
    getEngine(),
    viewContext(),
    searchParams,
  ]);
  const data = await customFieldsPageData(engine, actor, params.model, context);
  if (!data) {
    return (
      <section className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold tracking-[-0.01em] md:text-2xl">
          {context.t("customFields.title")}
        </h1>
        <PermissionDenied
          title={context.t("views.denied.title")}
          text={context.t("views.denied.text")}
        />
      </section>
    );
  }
  return (
    <CustomFieldsManager
      // A new model or new data remounts the client state from the server's.
      key={data.subject}
      data={data}
      preview={previewCustomFieldAction}
      apply={applyCustomFieldAction}
      previewUndo={previewUndoAction}
      applyUndo={applyUndoAction}
    />
  );
}
