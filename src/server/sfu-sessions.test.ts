import {describe, expect, it, vi} from "vite-plus/test";

import {closeSfuSessions} from "./sfu-sessions";

const API = "https://rtc.live.cloudflare.com/v1/apps/app";

/** A fake SFU API: each session's state, and every request made. */
function sfu(sessions: Record<string, unknown>) {
  const requests: {method: string; url: string; body?: unknown; auth: string | null}[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : input.toString();
    const method = init?.method ?? "GET";
    requests.push({
      method,
      url,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      auth: new Headers(init?.headers).get("Authorization"),
    });
    if (method === "GET") {
      const state = sessions[url.slice(`${API}/sessions/`.length)];
      return state ? Response.json(state) : Response.json({errorCode: "not_found"}, {status: 404});
    }
    return Response.json({});
  });
  return {fetch, requests};
}

describe("closeSfuSessions", () => {
  it("closes every track and data channel, without renegotiating with the browser", async () => {
    const {fetch, requests} = sfu({
      call: {
        tracks: [
          {location: "local", mid: "0", trackName: "mic", status: "active"},
          {location: "remote", mid: "1", trackName: "theirs", status: "active"},
          {location: "remote", trackName: "pending", status: "waiting"},
        ],
      },
      talk: {dataChannels: [{id: 2}, {id: 3}]},
    });

    await closeSfuSessions(["call", "talk"], {appId: "app", token: "secret", fetch});

    const writes = requests.filter(r => r.method === "PUT");
    expect(writes).toEqual([
      {
        method: "PUT",
        url: `${API}/sessions/call/tracks/close`,
        body: {tracks: [{mid: "0"}, {mid: "1"}], force: true},
        auth: "Bearer secret",
      },
      {
        method: "PUT",
        url: `${API}/sessions/talk/datachannels/close`,
        body: {dataChannels: [{id: 2}, {id: 3}]},
        auth: "Bearer secret",
      },
    ]);
  });

  it("skips sessions the SFU no longer has, and carries on past failures", async () => {
    const {fetch, requests} = sfu({live: {tracks: [{mid: "0"}]}});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    fetch.mockRejectedValueOnce(new Error("offline"));

    await closeSfuSessions(["unreachable", "gone", "live"], {appId: "app", token: "t", fetch});

    expect(requests.filter(r => r.method === "PUT").map(r => r.url)).toEqual([
      `${API}/sessions/live/tracks/close`,
    ]);
    expect(error).toHaveBeenCalledOnce();
  });
});
