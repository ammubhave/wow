import {createFileRoute} from "@tanstack/react-router";

import {serveImage, storeImage} from "@/server/puzzle-files";
import {authorizeWorkspaceRequest} from "@/server/workspace-access";

// A team's custom reaction emoji, by the SHA-256 of their bytes. Small images only.
const MAX_EMOJI_BYTES = 256 * 1024;
const key = (workspaceId: string, fileId: string) => `emoji/${workspaceId}/${fileId}`;

export const Route = createFileRoute("/api/workspaces/$workspaceSlug/emoji/$fileId")({
  server: {
    handlers: {
      GET: async ({request, params: {workspaceSlug, fileId}}) => {
        const authz = await authorizeWorkspaceRequest(request, workspaceSlug);
        if (authz.response) return authz.response;
        return await serveImage(key(authz.workspace.id, fileId), {
          workspaceId: authz.workspace.id,
          userId: authz.session.user.id,
          area: "emoji",
        });
      },
      PUT: async ({request, params: {workspaceSlug, fileId}}) => {
        const authz = await authorizeWorkspaceRequest(request, workspaceSlug);
        if (authz.response) return authz.response;
        return await storeImage(request, key(authz.workspace.id, fileId), {
          fileId,
          verifySha256: true,
          archived: authz.workspace.archivedAt !== null,
          maxBytes: MAX_EMOJI_BYTES,
          usage: {workspaceId: authz.workspace.id, userId: authz.session.user.id, area: "emoji"},
        });
      },
    },
  },
});
