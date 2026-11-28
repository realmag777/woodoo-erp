// Webhook delivery (DIRECTRICES 10.5): the scheduler's entry point, protected by a shared secret
// header (core/webhooks/http.ts). Locally: `npm run webhooks:deliver`.
import { handleDeliveryRequest } from "@/core/webhooks/http";

export function POST(request: Request): Promise<Response> {
  return handleDeliveryRequest(request);
}

export function GET(request: Request): Promise<Response> {
  return handleDeliveryRequest(request);
}
