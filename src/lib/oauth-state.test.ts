import {describe, expect, it} from "vite-plus/test";

import {redirectWithError} from "./oauth-state";

describe("redirectWithError", () => {
  it("adds the message to a path", () => {
    expect(redirectWithError("/team", "No access")).toBe("/team?error_message=No+access");
  });

  it("keeps a query the path already has", () => {
    expect(redirectWithError("/team/settings?tab=a#x", "a&b=c")).toBe(
      "/team/settings?tab=a&error_message=a%26b%3Dc#x"
    );
  });

  it("encodes non-ASCII text", () => {
    const href = redirectWithError("/team", "无法连接");
    expect(new URL(href, "http://localhost").searchParams.get("error_message")).toBe("无法连接");
  });
});
