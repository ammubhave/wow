import {describe, expect, it, vi} from "vite-plus/test";

import {iceServersFor} from "./ice-servers";

const PREFIX = "https://wow.test/api/voice/waffles";
const TURN = [{urls: ["turn:turn.example:3478"], username: "u", credential: "c"}];

describe("iceServersFor", () => {
  it("fetches them with the extension's token, which partytracks would leave off", async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({iceServers: TURN})
    );
    const headers = new Headers({Authorization: "Bearer token"});
    expect(await iceServersFor(PREFIX, headers, fetch)).toEqual(TURN);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`${PREFIX}/generate-ice-servers`);
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer token");
  });

  it("leaves them to partytracks when signed in with the cookie", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    expect(await iceServersFor(PREFIX, new Headers(), fetch)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("fails the call's start when refused, rather than connecting without them", async () => {
    const fetch = vi.fn(async () => Response.json({errorCode: "unauthorized"}, {status: 401}));
    const headers = new Headers({Authorization: "Bearer stale"});
    await expect(iceServersFor(PREFIX, headers, fetch)).rejects.toThrow("401");
  });
});
