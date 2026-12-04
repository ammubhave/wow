import {ORPCError} from "@orpc/client";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

describe("signed-out pages", () => {
  let assign: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.resetModules();
    assign = vi.fn();
    vi.stubGlobal("window", {
      location: {
        origin: "https://example.test",
        pathname: "/team/puzzles/p1",
        search: "?x=1",
        hash: "#chat",
        assign,
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("recognises only the server's signed-out refusal", async () => {
    const {isSignedOutError} = await import("./signed-out");
    expect(isSignedOutError(new ORPCError("UNAUTHORIZED"))).toBe(true);
    expect(isSignedOutError(new ORPCError("FORBIDDEN"))).toBe(false);
    expect(isSignedOutError(new Error("UNAUTHORIZED"))).toBe(false);
  });

  it("sends a signed-in page to the login page, back to where it was, once", async () => {
    const {leaveSignedOutPage} = await import("./signed-out");
    leaveSignedOutPage(true);
    leaveSignedOutPage(true);
    expect(assign).toHaveBeenCalledTimes(1);
    const url = new URL(String(assign.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("redirectTo")).toBe("/team/puzzles/p1?x=1#chat");
  });

  it("leaves public pages alone", async () => {
    const {leaveSignedOutPage} = await import("./signed-out");
    leaveSignedOutPage(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it("stays put while signing out on purpose, and works again after signing back in", async () => {
    const {leaveSignedOutPage, signedIn, signingOut} = await import("./signed-out");
    signingOut();
    leaveSignedOutPage(true);
    expect(assign).not.toHaveBeenCalled();
    signedIn();
    leaveSignedOutPage(true);
    expect(assign).toHaveBeenCalledTimes(1);
  });
});
