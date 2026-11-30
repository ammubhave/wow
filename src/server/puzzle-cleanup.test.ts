import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {trashGoogleFile} from "./puzzle-cleanup";
import {GoogleTokenUnavailableError} from "./router/services/google";

const token = vi.hoisted(() => ({get: vi.fn<() => Promise<string | null>>(async () => "token")}));

// Only the class to extend: the workflow itself isn't run here.
vi.mock("cloudflare:workers", () => ({WorkflowEntrypoint: Object, env: {}}));
vi.mock("@/lib/db", () => ({db: {}}));
vi.mock("./router/services/google", () => ({
  GoogleTokenUnavailableError: class extends Error {},
  GoogleService: class {
    getAccessToken = token.get;
  },
}));

const googleError = (status: number, reason = "") =>
  new Response(JSON.stringify({error: {message: "nope", errors: [{reason}]}}), {status});

function googleAnswers(response: Response) {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("trashGoogleFile", () => {
  afterEach(() => vi.unstubAllGlobals());
  vi.spyOn(console, "error").mockImplementation(() => {});

  it("moves the file to the bin rather than deleting it for good", async () => {
    const fetch = googleAnswers(Response.json({}));
    await trashGoogleFile("w", "file");
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://www.googleapis.com/drive/v3/files/file?supportsAllDrives=true");
    expect(init).toMatchObject({method: "PATCH", body: JSON.stringify({trashed: true})});
  });

  it("is done when the file is gone, or Google refuses for good", async () => {
    googleAnswers(googleError(404));
    await trashGoogleFile("w", "file");
    googleAnswers(googleError(403, "insufficientFilePermissions"));
    await trashGoogleFile("w", "file");
  });

  it("throws, to be retried, for rate limits and Google's own errors", async () => {
    for (const response of [
      googleError(429),
      googleError(503),
      googleError(403, "userRateLimitExceeded"),
    ]) {
      googleAnswers(response);
      // oxlint-disable-next-line no-await-in-loop
      await expect(trashGoogleFile("w", "file")).rejects.toThrow();
    }
  });

  it("throws, so it isn't marked cleaned up, when the token can't be refreshed just now", async () => {
    const fetch = googleAnswers(Response.json({}));
    token.get.mockRejectedValueOnce(new GoogleTokenUnavailableError("503"));
    await expect(trashGoogleFile("w", "file")).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("leaves the file when Drive is disconnected", async () => {
    const fetch = googleAnswers(Response.json({}));
    token.get.mockResolvedValueOnce(null);
    await trashGoogleFile("w", "file");
    expect(fetch).not.toHaveBeenCalled();
  });
});
