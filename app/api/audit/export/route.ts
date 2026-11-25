// CSV export of the audit log's current filter and order (DIRECTRICES 5.4, 14.2, 14.3): GET with
// the page's own search params. Signed-in people with the `audit` capability only; a request a
// browser marks as coming from another site is refused.
import { auditCsvResponse } from "@/core/audit/csv";
import { requireUser } from "@/core/auth/session";
import { viewContext } from "@/core/views/format";

import { getEngine } from "@/app/_server/engine";

export async function GET(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") {
    return Response.json({ error: { code: "forbidden" } }, { status: 403 });
  }
  const { actor } = await requireUser();
  const url = new URL(request.url);
  return auditCsvResponse(await getEngine(), actor, url.searchParams, await viewContext());
}
