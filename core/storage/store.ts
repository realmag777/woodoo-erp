// Supabase Storage from the server only (DIRECTRICES 2.2, 14.5). Buckets are private and have no
// policy for `anon` or `authenticated`: objects are reached only here, with the secret key, after
// the caller's own permission check. Every use is a system job — withSystem with a job listed in
// docs/service-role-usage.md — so the privileged access is named and logged; the transaction
// also confirms that an object exists before it is downloaded.
import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { withSystem, type SystemJob } from "../db";

function storageClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secretKey) throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY must be set");
  return createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export class StorageFailure extends Error {
  constructor(readonly operation: "store" | "read" | "remove") {
    super(`storage ${operation} failed`);
  }
}

/** Stores `bytes` as a new object (never overwrites one). */
export async function storeObject(
  job: SystemJob,
  bucket: string,
  path: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<void> {
  await withSystem(job, async () => {
    const { error } = await storageClient()
      .storage.from(bucket)
      .upload(path, bytes, { contentType, upsert: false, cacheControl: "3600" });
    if (error) throw new StorageFailure("store");
  });
}

/** The bytes of an object, or null when it does not exist. */
export async function readObject(
  job: SystemJob,
  bucket: string,
  path: string,
): Promise<Uint8Array | null> {
  return withSystem(job, async (tx) => {
    const found = await tx`
      select 1 from storage.objects where bucket_id = ${bucket} and name = ${path}
    `;
    if (found.length === 0) return null;
    const { data, error } = await storageClient().storage.from(bucket).download(path);
    if (error || !data) throw new StorageFailure("read");
    return new Uint8Array(await data.arrayBuffer());
  });
}

/** Removes objects of one bucket, at most 100 per call to the Storage API. */
export async function removeObjects(
  job: SystemJob,
  bucket: string,
  paths: readonly string[],
): Promise<void> {
  for (let start = 0; start < paths.length; start += 100) {
    const chunk = paths.slice(start, start + 100);
    await withSystem(job, async () => {
      const { error } = await storageClient()
        .storage.from(bucket)
        .remove([...chunk]);
      if (error) throw new StorageFailure("remove");
    });
  }
}

/** Removes an object (e.g. one stored for a write that then failed). */
export async function removeObject(job: SystemJob, bucket: string, path: string): Promise<void> {
  await withSystem(job, async () => {
    const { error } = await storageClient().storage.from(bucket).remove([path]);
    if (error) throw new StorageFailure("remove");
  });
}
