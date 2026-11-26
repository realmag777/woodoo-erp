// Images of records (DIRECTRICES 14.5, core/storage/record-images.ts): served only to signed-in
// people who may read the record (permission, then RLS), from the private bucket, with the type
// sniffed from the bytes and nosniff. Guests get 401, not a redirect: it is an image, not a page.
import { getCurrentUser } from "@/core/auth/session";
import { recordImageResponse } from "@/core/storage/record-images";

import { getEngine } from "@/app/_server/engine";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ subject: string; id: string; column: string }> },
) {
  const [auth, engine, target] = await Promise.all([getCurrentUser(), getEngine(), params]);
  return recordImageResponse(engine, request, auth?.actor ?? null, target);
}
