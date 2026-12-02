import {z} from "zod";

const REALTIME_API = "https://rtc.live.cloudflare.com/v1";

/** The parts of the SFU's session state used here (anything unexpected is left out). */
const sessionStateSchema = z.object({
  tracks: z
    .array(z.object({mid: z.string().optional().catch(undefined)}))
    .optional()
    .catch(undefined),
  dataChannels: z
    .array(z.object({id: z.number().optional().catch(undefined)}))
    .optional()
    .catch(undefined),
});

/**
 * Closes every track and data channel of these SFU sessions, so they neither receive nor send
 * anything more: for someone no longer in the workspace (see disconnectFromWorkspace).
 *
 * Needed because media never goes through WOW. Once a track is pulled into someone's session, the
 * SFU keeps sending it there until that session closes it; the room dropping them from the call,
 * and the voice proxy refusing their requests, only stop new pulls. Their browser leaves the call
 * when cut off (see VoiceProvider), but this doesn't depend on it.
 *
 * Tracks are closed with `force`, without renegotiating with the browser (which is no longer
 * listened to). Best effort: a session already gone, or that can't be reached, is skipped.
 */
export async function closeSfuSessions(
  sessionIds: string[],
  {
    appId,
    token,
    fetch: fetchImpl = (input, init) => fetch(input, init),
  }: {appId: string; token: string; fetch?: typeof fetch}
) {
  const headers = {Authorization: `Bearer ${token}`, "Content-Type": "application/json"};
  const closeSession = async (sessionId: string) => {
    const session = `${REALTIME_API}/apps/${appId}/sessions/${encodeURIComponent(sessionId)}`;
    const response = await fetchImpl(session, {headers});
    if (!response.ok) return;
    const state = sessionStateSchema.catch({}).parse(await response.json().catch(() => null));
    const mids = (state.tracks ?? []).flatMap(({mid}) => (mid ? [{mid}] : []));
    const channels = (state.dataChannels ?? []).flatMap(({id}) => (id === undefined ? [] : [{id}]));
    await Promise.all([
      mids.length > 0 &&
        fetchImpl(`${session}/tracks/close`, {
          method: "PUT",
          headers,
          body: JSON.stringify({tracks: mids, force: true}),
        }),
      channels.length > 0 &&
        fetchImpl(`${session}/datachannels/close`, {
          method: "PUT",
          headers,
          body: JSON.stringify({dataChannels: channels}),
        }),
    ]);
  };
  const results = await Promise.allSettled(sessionIds.map(closeSession));
  for (const result of results) {
    if (result.status === "rejected") console.error("Couldn't close an SFU session", result.reason);
  }
}
