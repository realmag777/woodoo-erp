// REST API documentation (DIRECTRICES 10.6): a server-rendered page from the OpenAPI document —
// the signed-in person's own view (custom fields included; a key never sees more), the public
// shape for a guest. Public (core/auth/proxy-routes.ts publicPages): it shows no records.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { getCurrentUser } from "@/core/auth/session";
import { ApiDocs } from "@/core/rest/components/api-docs";
import { docsView } from "@/core/rest/docs-view";
import { openApiDocument } from "@/core/rest/openapi";
import { viewContext } from "@/core/views/format";
import { modules } from "@/modules";

import { getEngine } from "@/app/_server/engine";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("restDocs");
  return { title: t("title") };
}

export default async function ApiDocsPage() {
  const [auth, engine, context, t, tc] = await Promise.all([
    getCurrentUser(),
    getEngine(),
    viewContext(),
    getTranslations("restDocs"),
    getTranslations("common"),
  ]);
  const document = await openApiDocument(engine, auth?.actor ?? null, modules, context);
  return (
    <ApiDocs
      view={docsView(document)}
      texts={{
        appName: tc("appName"),
        title: t("title"),
        description: t("description"),
        notice: auth ? t("own") : t("public"),
        openapi: t("openapi"),
        keys: auth ? t("keys") : null,
        rules: t("rules"),
        endpoints: t("endpoints"),
        models: t("models"),
        method: t("method"),
        path: t("path"),
        summary: t("summary"),
        field: t("field"),
        type: t("type"),
        required: t("required"),
        notes: t("notes"),
        yes: t("yes"),
        readOnly: t("readOnly"),
        custom: t("custom"),
      }}
    />
  );
}
