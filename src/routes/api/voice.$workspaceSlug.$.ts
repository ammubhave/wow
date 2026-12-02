import {createFileRoute} from "@tanstack/react-router";
import {routePartyTracksRequest} from "partytracks/server";
import {z} from "zod";

import {getWorkspaceRoom} from "@/server/do/workspace";
import {isAllowedDataChannelBody, partyTracksRequest, sfuBoundRequest} from "@/server/voice-proxy";
import {authorizeWorkspaceRequest} from "@/server/workspace-access";

// What partytracks sends to add tracks to a session; "remote" ones are pulls of someone else's.
const newTracksSchema = z.object({
  tracks: z.array(
    z.object({
      location: z.string().optional(),
      sessionId: z.string().optional(),
      trackName: z.string().optional(),
    })
  ),
});

/** An error in the shape partytracks reads from the SFU API (it retries pulls on errors). */
const sfuError = (status: number, errorCode: string, errorDescription: string) =>
  Response.json({errorCode, errorDescription}, {status});

// Proxies a workspace member's WebRTC signaling to Cloudflare's Realtime SFU (partytracks), adding
// the app's credentials so they never reach the browser. Media itself flows between the browser
// and Cloudflare, never through here.
//
// The SFU has no permissions of its own, so this is where access is enforced, with the workspace
// room as the authority (it knows who's in which call):
// - new sessions are rate limited per person, and recorded as theirs, so presence can't claim
//   someone else's tracks, and only they may change them (everything sent to an existing session);
// - pulling a track requires being visibly in the same room as whoever published it;
// - only the requests partytracks makes are forwarded (see partyTracksRequest), plus the talk
//   connection's data channel ones, for its one channel (see isAllowedDataChannelBody).
// Refusals are JSON in the SFU's shape: refused a session, partytracks gets no session id, which
// the voice engine notices at once (see callFailure$) and tells you.
async function handle(request: Request, workspaceSlug: string) {
  const authz = await authorizeWorkspaceRequest(request, workspaceSlug);
  if (authz.response) {
    return sfuError(
      authz.response.status,
      "unauthorized",
      "Not allowed in this workspace's calls."
    );
  }
  const appId = process.env.SFU_APP_ID;
  const token = process.env.SFU_APP_TOKEN;
  if (!appId || !token) {
    return sfuError(503, "not_configured", "Voice calls are not configured on this server.");
  }

  const prefix = `/api/voice/${workspaceSlug}`;
  const url = new URL(request.url);
  if (!url.pathname.startsWith(`${prefix}/`)) return sfuError(404, "not_found", "Not found.");
  const path = url.pathname.slice(prefix.length);
  const parsed = partyTracksRequest(request.method, path, url.search);
  if (!parsed) return sfuError(404, "not_found", "Not a voice request this server makes.");
  const {kind} = parsed;
  const room = getWorkspaceRoom(authz.workspace.id);
  const userId = authz.session.user.id;
  if ("sessionId" in parsed && !(await room.isVoiceSessionOwner(parsed.sessionId, userId))) {
    return sfuError(403, "forbidden", "Not your voice session.");
  }
  const forward = async () =>
    routePartyTracksRequest({
      appId,
      token,
      // Optional: a TURN relay for people on networks that block WebRTC's UDP.
      turnServerAppId: process.env.TURN_SERVER_APP_ID,
      turnServerAppToken: process.env.TURN_SERVER_APP_TOKEN,
      prefix,
      // Only whoever created an SFU session may change it: checked above, against the room's
      // record, not partytracks' cookie. The extension signs in with a token from another origin,
      // so that cookie never came back, and every request to its sessions was refused.
      lockSessionToInitiator: false,
      // Without the person's cookies, token and other headers (see sfuBoundRequest).
      request: await sfuBoundRequest(request),
    });

  if (kind === "newSession") {
    if (!(await room.allowVoiceSession(userId))) {
      return sfuError(429, "rate_limited", "Too many voice connections. Try again in a minute.");
    }
    const response = await forward();
    if (response.ok) {
      const {sessionId}: {sessionId?: unknown} = await response.clone().json();
      if (typeof sessionId !== "string") {
        return sfuError(502, "bad_gateway", "Could not start a voice session. Try again.");
      }
      // Recorded before the browser learns the id, so its presence update can be checked.
      await room.registerVoiceSession(sessionId, userId);
    }
    return response;
  }

  if (kind === "newTracks") {
    const body = newTracksSchema.safeParse(
      await request
        .clone()
        .json()
        .catch(() => null)
    );
    if (!body.success) return sfuError(400, "bad_request", "The track request is not valid.");
    const pulls = body.data.tracks.filter(track => track.location === "remote");
    if (pulls.length > 0) {
      const wanted = pulls.flatMap(({sessionId, trackName}) =>
        sessionId && trackName ? [{sessionId, trackName}] : []
      );
      const allowed =
        wanted.length === pulls.length && (await room.canPullVoiceTracks(userId, wanted));
      if (!allowed) {
        // Also hit briefly when joining (the pull can beat the room hearing you joined);
        // partytracks retries with backoff.
        return sfuError(403, "forbidden", "Join the call to hear it.");
      }
    }
  }

  if (
    kind === "establishDataChannels" ||
    kind === "newDataChannels" ||
    kind === "closeDataChannels"
  ) {
    const body: unknown = await request
      .clone()
      .json()
      .catch(() => null);
    if (!isAllowedDataChannelBody(kind, body)) {
      return sfuError(400, "bad_request", "Not a data channel request this server makes.");
    }
  }

  return await forward();
}

export const Route = createFileRoute("/api/voice/$workspaceSlug/$")({
  server: {
    handlers: {
      GET: ({request, params: {workspaceSlug}}) => handle(request, workspaceSlug),
      POST: ({request, params: {workspaceSlug}}) => handle(request, workspaceSlug),
      PUT: ({request, params: {workspaceSlug}}) => handle(request, workspaceSlug),
    },
  },
});
