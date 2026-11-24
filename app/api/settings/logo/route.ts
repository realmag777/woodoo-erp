// The company logo (DIRECTRICES 14.5): served only to signed-in people, from the private bucket,
// with the type sniffed from the bytes and nosniff (core/settings/logo.ts). Guests get 401, not a
// redirect: it is an image, not a page.
import { getCurrentUser } from "@/core/auth/session";
import { logoResponse } from "@/core/settings/logo";

export async function GET(request: Request) {
  const auth = await getCurrentUser();
  return logoResponse(request, auth?.actor ?? null);
}
