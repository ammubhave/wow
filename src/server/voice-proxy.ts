/**
 * The requests partytracks (0.0.56) makes to the voice proxy, by method and path (after the
 * proxy's prefix): the only ones the proxy forwards to the SFU, so a workspace member can't use
 * the app's SFU credentials for anything else (other sessions' internals, other API calls).
 */
export type PartyTracksRequest =
  | {kind: "newSession"}
  | {kind: "iceServers"}
  | {kind: "newTracks"; sessionId: string}
  | {kind: "renegotiate" | "updateTracks" | "closeTracks"; sessionId: string};

// SFU session ids are hex; this only needs to rule out anything that isn't a plain segment.
const SESSION_ID = "[A-Za-z0-9_-]{1,128}";

const ROUTES: [method: string, path: RegExp, kind: PartyTracksRequest["kind"]][] = [
  ["POST", /^\/sessions\/new$/, "newSession"],
  ["GET", /^\/generate-ice-servers$/, "iceServers"],
  ["POST", new RegExp(`^/sessions/(${SESSION_ID})/tracks/new$`), "newTracks"],
  ["PUT", new RegExp(`^/sessions/(${SESSION_ID})/renegotiate$`), "renegotiate"],
  ["PUT", new RegExp(`^/sessions/(${SESSION_ID})/tracks/update$`), "updateTracks"],
  ["PUT", new RegExp(`^/sessions/(${SESSION_ID})/tracks/close$`), "closeTracks"],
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
