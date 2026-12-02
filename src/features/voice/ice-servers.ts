/**
 * The ICE servers (STUN, and TURN for networks that block WebRTC's UDP) for a call, fetched here
 * when requests sign in with a token (the Chrome extension), or undefined to let partytracks fetch
 * them itself (the website, with its cookie).
 *
 * partytracks (0.0.56) fetches `${prefix}/generate-ice-servers` with a plain `fetch`, without the
 * `headers` it's configured with (those only go on its session requests). Signed in with a token,
 * that request carries no sign-in at all, so the voice proxy refused it and calls from the
 * extension never connected. Fetched here with the token, they're handed to partytracks up front.
 *
 * The website keeps partytracks' own fetch, which runs alongside its new session (one round trip
 * instead of two when joining) and fetches fresh TURN credentials whenever it reconnects. Handed in
 * up front, they're fetched once per call connection; they last a day (partytracks' TTL).
 */
export async function iceServersFor(
  prefix: string,
  headers: Headers,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init)
): Promise<RTCIceServer[] | undefined> {
  if (!headers.has("Authorization")) return undefined;
  const response = await fetchImpl(`${prefix}/generate-ice-servers`, {
    headers: new Headers(headers),
  });
  if (!response.ok) throw new Error(`Couldn't get ICE servers: ${response.status}`);
  const {iceServers}: {iceServers?: RTCIceServer[]} = await response.json();
  if (!Array.isArray(iceServers)) throw new Error("No ICE servers");
  return iceServers;
}
