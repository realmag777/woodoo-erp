// CSV export of a model's list (DIRECTRICES 5.4, 14.2, 14.3): GET with the list's own search
// params. Signed-in people only (cookie session); a request that a browser marks as coming from
// another site is refused, so no other site can make the browser download data cross-site.
import { requireUser } from "@/core/auth/session";
import { csvExportResponse } from "@/core/views/csv-export";
import { viewContext } from "@/core/views/format";

import { getEngine } from "@/app/_server/engine";

export async function GET(
  request: Request,
  { params }: RouteContext<"/api/models/[subject]/export">,
) {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") {
    return Response.json({ error: { code: "forbidden" } }, { status: 403 });
  }
  const { actor } = await requireUser();
  const { subject } = await params;
  const url = new URL(request.url);
  return csvExportResponse(
    await getEngine(),
    actor,
    subject,
    url.searchParams,
    await viewContext(),
  );
}
