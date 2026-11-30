import {describe, expect, it} from "vite-plus/test";

import {partyTracksRequest} from "./voice-proxy";

describe("partyTracksRequest", () => {
  it("knows each request partytracks makes", () => {
    expect(partyTracksRequest("POST", "/sessions/new", "")).toEqual({kind: "newSession"});
    expect(partyTracksRequest("GET", "/generate-ice-servers", "")).toEqual({kind: "iceServers"});
    expect(partyTracksRequest("POST", "/sessions/abc123/tracks/new", "")).toEqual({
      kind: "newTracks",
      sessionId: "abc123",
    });
    expect(partyTracksRequest("PUT", "/sessions/abc123/renegotiate", "")).toEqual({
      kind: "renegotiate",
      sessionId: "abc123",
    });
    expect(partyTracksRequest("PUT", "/sessions/abc123/tracks/update", "")).toEqual({
      kind: "updateTracks",
      sessionId: "abc123",
    });
    expect(partyTracksRequest("PUT", "/sessions/abc123/tracks/close", "")).toEqual({
      kind: "closeTracks",
      sessionId: "abc123",
    });
  });

  it("refuses the wrong method", () => {
    expect(partyTracksRequest("GET", "/sessions/new", "")).toBeNull();
    expect(partyTracksRequest("GET", "/sessions/abc123", "")).toBeNull();
    expect(partyTracksRequest("PUT", "/sessions/abc123/tracks/new", "")).toBeNull();
    expect(partyTracksRequest("POST", "/sessions/abc123/renegotiate", "")).toBeNull();
    expect(partyTracksRequest("DELETE", "/sessions/abc123/tracks/close", "")).toBeNull();
  });

  it("refuses anything else the SFU API has", () => {
    expect(partyTracksRequest("GET", "/sessions/abc123", "")).toBeNull();
    expect(partyTracksRequest("POST", "/sessions/abc123/datachannels/new", "")).toBeNull();
    expect(partyTracksRequest("POST", "/sessions", "")).toBeNull();
    expect(partyTracksRequest("GET", "/", "")).toBeNull();
    expect(partyTracksRequest("GET", "", "")).toBeNull();
  });

  it("refuses paths that aren't in plain form", () => {
    expect(partyTracksRequest("POST", "/sessions/new/", "")).toBeNull();
    expect(partyTracksRequest("POST", "//sessions/new", "")).toBeNull();
    expect(partyTracksRequest("POST", "/sessions//tracks/new", "")).toBeNull();
    expect(partyTracksRequest("POST", "/sessions/abc%2F123/tracks/new", "")).toBeNull();
    expect(partyTracksRequest("POST", "/sessions/%6eew", "")).toBeNull();
    expect(partyTracksRequest("POST", "/sessions/../sessions/new", "")).toBeNull();
    expect(partyTracksRequest("POST", "/sessions/a.b/tracks/new", "")).toBeNull();
  });

  it("refuses query strings", () => {
    expect(partyTracksRequest("POST", "/sessions/new", "?thirdparty=true")).toBeNull();
  });
});
