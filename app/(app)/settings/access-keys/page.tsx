// Access keys (DIRECTRICES 2.6, 10.3, SPEC "MCP"): the signed-in person's own MCP keys
// (`?type=mcp`, the default) or REST keys (`?type=rest`) — create one with a preset and a model ×
// level table (never more than their role), see its plaintext once, revoke it. Linked from the
// user menu and Settings.
import type { Metadata } from "next";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";

import { requestHost } from "@/core/auth/request";
import { requireUser } from "@/core/auth/session";
import { AccessKeysManager } from "@/core/keys/components/access-keys-manager";
import { accessKeysPageData } from "@/core/keys/view";
import { SectionDenied } from "@/core/settings/components/section-header";
import { viewContext } from "@/core/views/format";
import { modules } from "@/modules";

import { getEngine } from "@/app/_server/engine";
import { createKeyAction, revokeKeyAction } from "@/app/_server/key-actions";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("keys.title") };
}

/** The MCP endpoint, or the REST API's base address, as the browser reaches this site. */
function endpointOf(list: Headers, type: "mcp" | "rest"): string {
  const host = requestHost(list) ?? "127.0.0.1:3300";
  const forwarded = list.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = forwarded === "https" || forwarded === "http" ? forwarded : "http";
  return `${protocol}://${host}${type === "rest" ? "/api/v1" : "/api/mcp"}`;
}

export default async function AccessKeysPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ actor }, engine, context, list, params] = await Promise.all([
    requireUser(),
    getEngine(),
    viewContext(),
    headers(),
    searchParams,
  ]);
  const type = params.type === "rest" ? "rest" : "mcp";
  const data = await accessKeysPageData(
    engine,
    actor,
    type,
    endpointOf(list, type),
    context,
    modules,
  );
  if (!data) {
    return (
      <SectionDenied
        title={context.t("keys.title")}
        deniedTitle={context.t("views.denied.title")}
        deniedText={context.t("views.denied.text")}
      />
    );
  }
  return <AccessKeysManager data={data} create={createKeyAction} revoke={revokeKeyAction} />;
}
