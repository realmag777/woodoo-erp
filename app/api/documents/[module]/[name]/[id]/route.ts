// A module's document of one record (e.g. an order's PDF, core/modules/documents.ts): signed-in
// people only — a guest gets 401, not a redirect (it is a file, not a page) — and a request a
// browser marks as cross-site is refused, so no other site can make the browser fetch it.
import { getCurrentUser } from "@/core/auth/session";
import { moduleDocumentResponse } from "@/core/modules/documents";
import { viewContext } from "@/core/views/format";

import { modules } from "@/modules";

import { getEngine } from "@/app/_server/engine";

export async function GET(
  request: Request,
  { params }: RouteContext<"/api/documents/[module]/[name]/[id]">,
) {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") {
    return Response.json({ error: { code: "forbidden" } }, { status: 403 });
  }
  const auth = await getCurrentUser();
  if (!auth) return Response.json({ error: { code: "unauthenticated" } }, { status: 401 });
  return moduleDocumentResponse(
    await getEngine(),
    modules,
    auth.actor,
    await params,
    await viewContext(),
  );
}
