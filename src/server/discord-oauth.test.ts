import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {discordRedirectUri, guildFromCode} from "./discord-oauth";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("discordRedirectUri", () => {
  it("is the callback on the request's origin, as the authorize form sends it", () => {
    expect(
      discordRedirectUri("https://www.wafflehaus.io/api/oauth/discord?code=c&guild_id=1&state=s")
    ).toBe("https://www.wafflehaus.io/api/oauth/discord");
  });
});

describe("guildFromCode", () => {
  it("exchanges the code with the secret and redirect URI, and returns the guild", async () => {
    vi.stubEnv("VITE_DISCORD_CLIENT_ID", "client");
    const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({access_token: "t", guild: {id: "123", name: "Team"}})
    );
    vi.stubGlobal("fetch", fetch);
    await expect(guildFromCode("code", "https://x.test/api/oauth/discord", "secret")).resolves.toBe(
      "123"
    );
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://discord.com/api/v10/oauth2/token");
    const body = init.body;
    if (!(body instanceof URLSearchParams)) throw new Error("Not a form body");
    expect(Object.fromEntries(body)).toEqual({
      client_id: "client",
      client_secret: "secret",
      grant_type: "authorization_code",
      code: "code",
      redirect_uri: "https://x.test/api/oauth/discord",
    });
  });

  it("returns null when Discord refuses the code", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({error: "invalid_grant"}, {status: 400}))
    );
    await expect(guildFromCode("code", "https://x.test/api/oauth/discord", "s")).resolves.toBe(
      null
    );
  });

  it("returns null when the token comes without a guild", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({access_token: "t"}))
    );
    await expect(guildFromCode("code", "https://x.test/api/oauth/discord", "s")).resolves.toBe(
      null
    );
  });
});
