// The address of a record's image (core/storage/record-images.ts, /api/images), shared by server
// and browser code. The object's random name goes into the query, so a new image is a new
// address and the browser never shows a cached old one.

/** `/api/images/<subject>/<id>/<column>?v=<object id>` for the image stored as `name`. */
export function recordImageUrl(subject: string, id: string, column: string, name: string): string {
  const version = name.slice(name.lastIndexOf("/") + 1, name.lastIndexOf("."));
  return `/api/images/${encodeURIComponent(subject)}/${encodeURIComponent(id)}/${encodeURIComponent(column)}?v=${encodeURIComponent(version)}`;
}
