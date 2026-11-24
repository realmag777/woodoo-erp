// JSON Schema of a model (DIRECTRICES 1.6, 11.2): GET, `?mode=read|create|update`. Signed-in
// people only (cookie session); a request a browser marks as coming from another site is
// refused, like the CSV export.
import { requireUser } from "@/core/auth/session";
import { viewContext } from "@/core/views/format";
import { modelSchemaResponse } from "@/core/views/schema-response";

import { getEngine } from "@/app/_server/engine";

export async function GET(
  request: Request,
  { params }: RouteContext<"/api/models/[subject]/schema">,
) {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") {
    return Response.json({ error: { code: "forbidden" } }, { status: 403 });
  }
  const { actor } = await requireUser();
  const { subject } = await params;
  return modelSchemaResponse(
    await getEngine(),
    actor,
    subject,
    new URL(request.url).searchParams,
    await viewContext(),
  );
}
