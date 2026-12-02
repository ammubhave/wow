import {z} from "zod";

import {TALK_CHANNEL} from "./voice";

/**
 * The requests partytracks (0.0.56) makes to the voice proxy, plus the data channel ones the talk
 * connection makes (talk-link.ts), by method and path (after the proxy's prefix): the only ones the
 * proxy forwards to the SFU, so a workspace member can't use the app's SFU credentials for anything
 * else (other sessions' internals, other API calls).
 */
export type PartyTracksRequest =
  | {kind: "newSession"}
  | {kind: "iceServers"}
  | {kind: "newTracks"; sessionId: string}
  | {kind: "renegotiate" | "updateTracks" | "closeTracks"; sessionId: string}
  | {kind: "establishDataChannels" | "newDataChannels" | "closeDataChannels"; sessionId: string};

// SFU session ids are hex; this only needs to rule out anything that isn't a plain segment.
const SESSION_ID = "[A-Za-z0-9_-]{1,128}";

const ROUTES: [method: string, path: RegExp, kind: PartyTracksRequest["kind"]][] = [
  ["POST", /^\/sessions\/new$/, "newSession"],
  ["GET", /^\/generate-ice-servers$/, "iceServers"],
  ["POST", new RegExp(`^/sessions/(${SESSION_ID})/tracks/new$`), "newTracks"],
  ["PUT", new RegExp(`^/sessions/(${SESSION_ID})/renegotiate$`), "renegotiate"],
  ["PUT", new RegExp(`^/sessions/(${SESSION_ID})/tracks/update$`), "updateTracks"],
  ["PUT", new RegExp(`^/sessions/(${SESSION_ID})/tracks/close$`), "closeTracks"],
  [
    "POST",
    new RegExp(`^/sessions/(${SESSION_ID})/datachannels/establish$`),
    "establishDataChannels",
  ],
  ["POST", new RegExp(`^/sessions/(${SESSION_ID})/datachannels/new$`), "newDataChannels"],
  ["PUT", new RegExp(`^/sessions/(${SESSION_ID})/datachannels/close$`), "closeDataChannels"],
];

/**
 * Which partytracks request this is, or null for anything else. `path` is the URL's pathname
 * after the prefix, exactly as sent: no double or trailing slashes and nothing percent-encoded
 * (partytracks sends none), so what's checked here is what the SFU sees. `search` must be empty
 * (partytracks only adds the extra params it's configured with, and this app configures none).
 */
export function partyTracksRequest(
  method: string,
  path: string,
  search: string
): PartyTracksRequest | null {
  if (search !== "" || path.includes("%") || path.includes("//") || path.endsWith("/")) return null;
  for (const [routeMethod, pattern, kind] of ROUTES) {
    if (method !== routeMethod) continue;
    const match = pattern.exec(path);
    if (!match) continue;
    if (kind === "newSession" || kind === "iceServers") return {kind};
    return {kind, sessionId: match[1]!};
  }
  return null;
}

const sessionIdSchema = z.string().regex(new RegExp(`^${SESSION_ID}$`));

/**
 * What the talk connection may send for each data channel request (anything else is refused):
 * - establish: only the SFU's own `server-events` channel, which sets up the data transport;
 * - new: only TALK_CHANNEL, published on your own session or pulled from someone else's (no
 *   replying, so subscribers can't send anything back);
 * - close: channels by id.
 */
const DATA_CHANNEL_BODIES = {
  establishDataChannels: z.strictObject({
    dataChannel: z.strictObject({
      location: z.literal("remote"),
      dataChannelName: z.literal("server-events"),
    }),
  }),
  newDataChannels: z.strictObject({
    dataChannels: z
      .array(
        z.union([
          z.strictObject({location: z.literal("local"), dataChannelName: z.literal(TALK_CHANNEL)}),
          z.strictObject({
            location: z.literal("remote"),
            sessionId: sessionIdSchema,
            dataChannelName: z.literal(TALK_CHANNEL),
          }),
        ])
      )
      .min(1)
      .max(64),
  }),
  closeDataChannels: z.strictObject({
    dataChannels: z
      .array(z.strictObject({id: z.number().int().min(1).max(65534)}))
      .min(1)
      .max(64),
  }),
};

/**
 * Whether a data channel request's body is one the talk connection makes. Pulling anyone's talk
 * channel needs only workspace membership (checked before this): it says nothing but whether they're
 * talking, which every member sees on the board anyway, and session ids only reach members.
 */
export function isAllowedDataChannelBody(
  kind: "establishDataChannels" | "newDataChannels" | "closeDataChannels",
  body: unknown
) {
  return DATA_CHANNEL_BODIES[kind].safeParse(body).success;
}

/**
 * The request to hand partytracks' `routePartyTracksRequest`, which passes on every header it's
 * given to Cloudflare's Realtime API (overwriting only Authorization): with the original, that was
 * the person's WOW session cookie, the extension's access token, their IP address and browser.
 * The SFU needs none of it, only the body and its type (and length: partytracks only forwards a
 * body whose Content-Length says there is one).
 */
export async function sfuBoundRequest(request: Request): Promise<Request> {
  const body =
    request.method === "GET" || request.method === "HEAD" ? null : await request.arrayBuffer();
  const headers = new Headers();
  if (body) {
    headers.set("Content-Type", request.headers.get("Content-Type") ?? "application/json");
    headers.set("Content-Length", String(body.byteLength));
  }
  return new Request(request.url, {method: request.method, headers, body});
}
