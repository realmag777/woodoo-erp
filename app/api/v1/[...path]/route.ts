// The REST API (DIRECTRICES 10): every path under /api/v1, authenticated by a REST access key
// (core/rest/http.ts). No cookies: the key is the only credential.
import { handleRestRequest } from "@/core/rest/http";
import { modules } from "@/modules";

import { getEngine } from "@/app/_server/engine";

const deps = { engine: getEngine, manifests: modules };

function handle(request: Request): Promise<Response> {
  return handleRestRequest(request, deps);
}

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const PUT = handle;
export const DELETE = handle;
