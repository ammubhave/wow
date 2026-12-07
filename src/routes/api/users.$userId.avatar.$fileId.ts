import {createFileRoute} from "@tanstack/react-router";
import {env} from "cloudflare:workers";
import {eq} from "drizzle-orm";

import {avatarKeyPrefix, MAX_AVATAR_BYTES, uploadedAvatarId} from "@/lib/avatar";
import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {serveImage, storeImage} from "@/server/puzzle-files";
import {getHeadersSession} from "@/server/request-session";

// A person's own profile picture, by the SHA-256 of its bytes. Anyone signed in can see it (it
// shows next to their name everywhere); only they can upload one. The profile page then points
// their account at it.
const key = (userId: string, fileId: string) => avatarKeyPrefix(userId) + fileId;

export const Route = createFileRoute("/api/users/$userId/avatar/$fileId")({
  server: {
    handlers: {
      GET: async ({request, params: {userId, fileId}}) => {
        const session = await getHeadersSession(request.headers);
        if (!session) return new Response(null, {status: 401});
        return await serveImage(key(userId, fileId), {
          workspaceId: "",
          userId: session.user.id,
          area: "avatar",
        });
      },
      PUT: async ({request, params: {userId, fileId}}) => {
        const session = await getHeadersSession(request.headers);
        if (!session) return new Response(null, {status: 401});
        if (session.user.id !== userId) return new Response(null, {status: 403});
        const response = await storeImage(request, key(userId, fileId), {
          fileId,
          verifySha256: true,
          archived: false,
          maxBytes: MAX_AVATAR_BYTES,
          usage: {workspaceId: "", userId, area: "avatar"},
        });
        if (response.ok) await removeOldAvatars(userId, fileId);
        return response;
      },
    },
  },
});

/**
 * Deletes their earlier uploads, keeping the new one and the one their account still shows (it
 * switches to the new one right after this, and goes on the next upload).
 */
async function removeOldAvatars(userId: string, newId: string) {
  const [user] = await db
    .select({image: schema.user.image})
    .from(schema.user)
    .where(eq(schema.user.id, userId));
  const keep = new Set([newId, uploadedAvatarId(userId, user?.image)]);
  const listing = await env.R2.list({prefix: avatarKeyPrefix(userId)});
  const old = listing.objects
    .map(object => object.key)
    .filter(k => !keep.has(k.slice(avatarKeyPrefix(userId).length)));
  if (old.length > 0) await env.R2.delete(old);
}
