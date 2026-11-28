import {env} from "cloudflare:workers";

import {ARCHIVED_MESSAGE_START} from "@/lib/archived";
import {getHeadersSession} from "@/server/request-session";
import {meter} from "@/server/usage";
import {puzzleRoomAccess, trackWorkspaceRequest} from "@/server/workspace-access";

// Images shared on a puzzle (chat, whiteboard), stored in R2 under `<area>/<puzzleId>/<id>`. Ids
// are content hashes, so a file never changes once uploaded.
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export const puzzleFilesPrefix = (area: string, puzzleId: string) => `${area}/${puzzleId}/`;

async function authorize(request: Request, puzzleId: string) {
  const session = await getHeadersSession(request.headers);
  if (!session) return {denied: new Response(null, {status: 401})} as const;
  const access = await puzzleRoomAccess(puzzleId, session.user.id);
  if (!access) return {denied: new Response(null, {status: 404})} as const;
  const {workspaceId, archived} = access;
  trackWorkspaceRequest(request, {workspaceId, userId: session.user.id});
  return {workspaceId, archived, userId: session.user.id} as const;
}

async function sha256Hex(body: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", body);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/** Image types members may upload (chat images, whiteboard files, custom emoji). */
const IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  // Also accepted by Excalidraw's image tool.
  "image/x-icon",
  "image/jfif",
  // Excalidraw accepts SVG images on whiteboards. SVG can carry script, so files are always
  // served with the headers below, which keep any upload from running as a page.
  "image/svg+xml",
]);

/**
 * Serves a stored image (content-addressed, so browsers may cache it forever). Uploads come from
 * members and are served from the app's own origin, so opening one directly must never run script
 * there (an SVG with a <script> would otherwise act as whoever opened the link): no sniffing, no
 * scripts or other loads, and a sandboxed (opaque) origin. <img> tags in the app are unaffected.
 */
export async function serveImage(key: string, usage: StorageUsage) {
  const object = await env.R2.get(key);
  r2Op("r2_class_b_ops", usage);
  if (object === null) return new Response(null, {status: 404});
  const contentType = object.httpMetadata?.contentType ?? "";
  return new Response(object.body, {
    headers: {
      "Content-Type": IMAGE_TYPES.has(contentType) ? contentType : "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
      // Content-addressed: the browser can keep it forever (one R2 read per viewer).
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}

/** Who read or stored a file, for usage metering (see src/server/usage.ts). */
export type StorageUsage = {workspaceId: string; userId: string; area: string};

const r2Op = (op: "r2_class_a_ops" | "r2_class_b_ops", {workspaceId, userId, area}: StorageUsage) =>
  meter({workspaceId, meter: op, quantity: 1, detail: area, userId});

/**
 * Stores an uploaded image under `key`. With `verifySha256`, `fileId` must be the SHA-256 of the
 * bytes, so nobody can put different content under an id someone else will send. A new file is
 * metered for its workspace (a re-upload of the same content isn't). Nothing is stored for an
 * `archived` (read-only) workspace, like every other change to one; it's required so that no
 * upload route can forget to say.
 */
export async function storeImage(
  request: Request,
  key: string,
  {
    fileId,
    usage,
    archived,
    verifySha256 = false,
    maxBytes = MAX_IMAGE_BYTES,
  }: {
    fileId: string;
    usage: StorageUsage;
    archived: boolean;
    verifySha256?: boolean;
    maxBytes?: number;
  }
) {
  if (archived) {
    return new Response(`${ARCHIVED_MESSAGE_START}, so it's read-only.`, {status: 403});
  }
  const contentType = (request.headers.get("content-type") ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
  if (!IMAGE_TYPES.has(contentType)) return new Response(null, {status: 415});
  const body = await request.arrayBuffer();
  if (body.byteLength > maxBytes) return new Response(null, {status: 413});
  if (verifySha256 && (await sha256Hex(body)) !== fileId) return new Response(null, {status: 400});
  // Already there (same content): skip the write.
  r2Op("r2_class_b_ops", usage);
  if ((await env.R2.head(key)) === null) {
    await env.R2.put(key, body, {httpMetadata: {contentType}});
    r2Op("r2_class_a_ops", usage);
    meter({
      workspaceId: usage.workspaceId,
      meter: "r2_bytes_added",
      quantity: body.byteLength,
      detail: usage.area,
      userId: usage.userId,
    });
  }
  return new Response(null, {status: 204});
}

/**
 * GET/PUT handlers for one area's puzzle images (see `storeImage` for `verifySha256`). `usageArea`
 * names the area in usage metering (e.g. `puzzle_chat`).
 */
export function puzzleFileHandlers(
  area: string,
  {verifySha256 = false, usageArea}: {verifySha256?: boolean; usageArea: string}
) {
  type Params = {params: {puzzleId: string; fileId: string}; request: Request};
  return {
    GET: async ({request, params: {puzzleId, fileId}}: Params) => {
      const authz = await authorize(request, puzzleId);
      if (authz.denied) return authz.denied;
      return await serveImage(puzzleFilesPrefix(area, puzzleId) + fileId, {
        workspaceId: authz.workspaceId,
        userId: authz.userId,
        area: usageArea,
      });
    },
    PUT: async ({request, params: {puzzleId, fileId}}: Params) => {
      const authz = await authorize(request, puzzleId);
      if (authz.denied) return authz.denied;
      return await storeImage(request, puzzleFilesPrefix(area, puzzleId) + fileId, {
        fileId,
        verifySha256,
        archived: authz.archived,
        usage: {workspaceId: authz.workspaceId, userId: authz.userId, area: usageArea},
      });
    },
  };
}

/** Deletes every file under `prefix` (when a puzzle's chat or whiteboard expires). */
export async function deletePuzzleFiles(bucket: R2Bucket, prefix: string, cursor?: string) {
  // Listings are paged (up to 1000 keys), so each page is deleted before fetching the next.
  const listing = await bucket.list({prefix, cursor});
  if (listing.objects.length > 0) await bucket.delete(listing.objects.map(object => object.key));
  if (listing.truncated) await deletePuzzleFiles(bucket, prefix, listing.cursor);
}
