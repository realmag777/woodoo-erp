// Access keys (DIRECTRICES 2.6, SPEC "MCP"): the signed-in person's own MCP keys — create one with
// a preset and a model × level table (never more than their role), see its plaintext once, revoke
// it. `?type=mcp` (REST keys come with stage 8). Linked from the user menu and Settings.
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

/** The MCP endpoint as the browser reaches this site. */
function endpointOf(list: Headers): string {
  const host = requestHost(list) ?? "127.0.0.1:3300";
  const forwarded = list.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = forwarded === "https" || forwarded === "http" ? forwarded : "http";
  return `${protocol}://${host}/api/mcp`;
}

export default async function AccessKeysPage() {
  const [{ actor }, engine, context, list] = await Promise.all([
    requireUser(),
    getEngine(),
    viewContext(),
    headers(),
  ]);
  const data = await accessKeysPageData(engine, actor, endpointOf(list), context, modules);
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
