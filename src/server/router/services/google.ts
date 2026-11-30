import {ORPCError} from "@orpc/server";
import {env} from "cloudflare:workers";
import {eq} from "drizzle-orm";
import {z} from "zod";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";

/**
 * Google couldn't give a fresh access token just now (rate limited, an error on its side, or the
 * network): worth trying again later. Not the same as Drive being disconnected.
 */
export class GoogleTokenUnavailableError extends Error {
  override name = "GoogleTokenUnavailableError";
}

const tokenErrorSchema = z.object({error: z.string().optional()});

export class GoogleService {
  /**
   * The workspace's Google access token, refreshed if it has expired. Null when Drive isn't
   * connected, or Google no longer accepts the grant (revoked or expired): an owner has to
   * reconnect. Throws `GoogleTokenUnavailableError` when Google couldn't refresh it just now.
   */
  async getAccessToken(workspaceId: string) {
    const workspace = await db.query.organization.findFirst({
      where: {id: workspaceId},
      columns: {googleAccessToken: true, googleRefreshToken: true, googleTokenExpiresAt: true},
    });
    if (!workspace) throw new ORPCError("NOT_FOUND");
    if (!workspace.googleAccessToken || !workspace.googleTokenExpiresAt) {
      return null;
    }
    if (workspace.googleTokenExpiresAt > new Date()) {
      return workspace.googleAccessToken;
    }
    if (!workspace.googleRefreshToken) {
      return null;
    }
    let resp: Response;
    try {
      resp = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: {"Content-Type": "application/x-www-form-urlencoded"},
        body: new URLSearchParams({
          refresh_token: workspace.googleRefreshToken,
          client_id: env.VITE_GOOGLE_API_CLIENT_ID,
          client_secret: env.GOOGLE_API_CLIENT_SECRET,
          grant_type: "refresh_token",
        }),
      });
    } catch (error) {
      throw new GoogleTokenUnavailableError(`Couldn't reach Google to refresh the token`, {
        cause: error,
      });
    }
    if (resp.status !== 200) {
      const text = await resp.text().catch(() => "");
      let code: string | undefined;
      try {
        code = tokenErrorSchema.parse(JSON.parse(text)).error;
      } catch {
        // Not Google's usual error body.
      }
      // Revoked, expired or the password changed: only reconnecting Drive fixes it.
      if (code === "invalid_grant") return null;
      throw new GoogleTokenUnavailableError(
        `Google answered ${resp.status} refreshing the token${code ? ` (${code})` : ""}`
      );
    }
    const tokens = z
      .object({access_token: z.string(), expires_in: z.number()})
      .parse(await resp.json());
    await db
      .update(schema.organization)
      .set({
        googleAccessToken: tokens.access_token,
        googleTokenExpiresAt: new Date(Date.now() + (tokens.expires_in - 60) * 1000),
      })
      .where(eq(schema.organization.id, workspaceId));
    return tokens.access_token;
  }
}
