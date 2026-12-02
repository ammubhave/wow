import {routePartyTracksRequest} from "partytracks/server";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {sfuBoundRequest} from "@/server/voice-proxy";

// In the Workers runtime itself: partytracks only forwards a body whose Content-Length header says
// there is one, so that header has to survive on a Request built here (see sfuBoundRequest).
describe("sfuBoundRequest in the Workers runtime", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("still has partytracks send the body, without the person's headers", async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      Response.json({})
    );
    vi.stubGlobal("fetch", fetch);
    const json = JSON.stringify({sessionDescription: {type: "answer", sdp: "v=0"}});
    await routePartyTracksRequest({
      appId: "app",
      token: "sfu-token",
      prefix: "/api/voice/w",
      lockSessionToInitiator: false,
      request: await sfuBoundRequest(
        new Request("https://wow.test/api/voice/w/sessions/s1/renegotiate", {
          method: "PUT",
          headers: {"Content-Type": "application/json", Cookie: "better-auth.session_token=secret"},
          body: json,
        })
      ),
    });
    const init = fetch.mock.calls[0]![1];
    expect(await new Response(init?.body).text()).toBe(json);
    expect(new Headers(init?.headers).has("Cookie")).toBe(false);
  });
});
