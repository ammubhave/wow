import {describe, expect, it} from "vite-plus/test";

import {isAllowedDataChannelBody, partyTracksRequest} from "./voice-proxy";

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

  it("knows the talk connection's data channel requests", () => {
    expect(partyTracksRequest("POST", "/sessions/abc123/datachannels/establish", "")).toEqual({
      kind: "establishDataChannels",
      sessionId: "abc123",
    });
    expect(partyTracksRequest("POST", "/sessions/abc123/datachannels/new", "")).toEqual({
      kind: "newDataChannels",
      sessionId: "abc123",
    });
    expect(partyTracksRequest("PUT", "/sessions/abc123/datachannels/close", "")).toEqual({
      kind: "closeDataChannels",
      sessionId: "abc123",
    });
    expect(partyTracksRequest("PUT", "/sessions/abc123/datachannels/new", "")).toBeNull();
    expect(partyTracksRequest("POST", "/sessions/abc123/datachannels/update", "")).toBeNull();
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
    expect(partyTracksRequest("PUT", "/sessions/abc123/datachannels/update", "")).toBeNull();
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

const establish = (dataChannel: unknown) =>
  isAllowedDataChannelBody("establishDataChannels", {dataChannel});
const create = (...dataChannels: unknown[]) =>
  isAllowedDataChannelBody("newDataChannels", {dataChannels});

describe("isAllowedDataChannelBody", () => {
  it("allows setting up the data transport, and nothing else through establish", () => {
    expect(establish({location: "remote", dataChannelName: "server-events"})).toBe(true);
    expect(establish({location: "remote", dataChannelName: "talk"})).toBe(false);
    expect(establish({location: "local", dataChannelName: "server-events"})).toBe(false);
    expect(isAllowedDataChannelBody("establishDataChannels", null)).toBe(false);
  });

  it("allows publishing and pulling only talk channels, without replies", () => {
    expect(create({location: "local", dataChannelName: "talk"})).toBe(true);
    expect(
      create(
        {location: "remote", sessionId: "abc", dataChannelName: "talk"},
        {location: "remote", sessionId: "def", dataChannelName: "talk"}
      )
    ).toBe(true);
    expect(create({location: "local", dataChannelName: "chat"})).toBe(false);
    expect(create({location: "remote", dataChannelName: "talk"})).toBe(false);
    expect(create({location: "remote", sessionId: "a/b", dataChannelName: "talk"})).toBe(false);
    expect(
      create({location: "remote", sessionId: "abc", dataChannelName: "talk", canReply: true})
    ).toBe(false);
    expect(create()).toBe(false);
  });

  it("allows closing channels by id", () => {
    expect(isAllowedDataChannelBody("closeDataChannels", {dataChannels: [{id: 3}]})).toBe(true);
    expect(isAllowedDataChannelBody("closeDataChannels", {dataChannels: [{id: 0}]})).toBe(false);
    expect(isAllowedDataChannelBody("closeDataChannels", {dataChannels: [{id: "3"}]})).toBe(false);
  });
});
