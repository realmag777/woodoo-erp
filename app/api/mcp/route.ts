// The MCP endpoint (DIRECTRICES 6.1): Streamable HTTP, stateless, authenticated by an MCP
// access key (core/mcp/http.ts). No cookies: the key is the only credential.
import { handleMcpRequest } from "@/core/mcp/http";
import { modules } from "@/modules";

import { getEngine } from "@/app/_server/engine";

const deps = { engine: getEngine, manifests: modules };

export function POST(request: Request): Promise<Response> {
  return handleMcpRequest(request, deps);
}

export function GET(request: Request): Promise<Response> {
  return handleMcpRequest(request, deps);
}

export function DELETE(request: Request): Promise<Response> {
  return handleMcpRequest(request, deps);
}
