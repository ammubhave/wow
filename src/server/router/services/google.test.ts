import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {GoogleService, GoogleTokenUnavailableError} from "./google";

const workspace = vi.hoisted(() => ({
  googleAccessToken: "old" as string | null,
  googleRefreshToken: "refresh" as string | null,
  googleTokenExpiresAt: new Date(0) as Date | null,
}));

vi.mock("cloudflare:workers", () => ({
  env: {VITE_GOOGLE_API_CLIENT_ID: "id", GOOGLE_API_CLIENT_SECRET: "secret"},
}));
vi.mock("@/lib/db", () => ({
  db: {
    query: {organization: {findFirst: async () => workspace}},
    update: () => ({set: () => ({where: async () => {}})}),
  },
}));
vi.mock("@/lib/db/schema", () => ({organization: {id: "id"}}));

function googleAnswers(response: Response | Error) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  if (response instanceof Error) fetch.mockRejectedValue(response);
  else fetch.mockResolvedValue(response);
  vi.stubGlobal("fetch", fetch);
}

describe("GoogleService.getAccessToken", () => {
  beforeEach(() => {
    workspace.googleAccessToken = "old";
    workspace.googleRefreshToken = "refresh";
    workspace.googleTokenExpiresAt = new Date(0);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("refreshes an expired token", async () => {
    googleAnswers(Response.json({access_token: "new", expires_in: 3600}));
    expect(await new GoogleService().getAccessToken("w")).toBe("new");
  });

  it("is null when Google no longer accepts the grant (Drive must be reconnected)", async () => {
    googleAnswers(Response.json({error: "invalid_grant"}, {status: 400}));
    expect(await new GoogleService().getAccessToken("w")).toBeNull();
  });

  it("is null with no refresh token", async () => {
    workspace.googleRefreshToken = null;
    expect(await new GoogleService().getAccessToken("w")).toBeNull();
  });

  it("throws, to be retried, when Google can't refresh it just now", async () => {
    for (const answer of [
      new Response("Rate Limit Exceeded", {status: 429}),
      Response.json({error: "internal_failure"}, {status: 503}),
      new TypeError("Network connection lost"),
    ]) {
      googleAnswers(answer);
      // oxlint-disable-next-line no-await-in-loop
      await expect(new GoogleService().getAccessToken("w")).rejects.toBeInstanceOf(
        GoogleTokenUnavailableError
      );
    }
  });
});
