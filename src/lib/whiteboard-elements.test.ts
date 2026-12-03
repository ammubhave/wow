import {describe, expect, it} from "vite-plus/test";

import {
  type ElementVersion,
  isNewerElement,
  type KnownVersions,
  mergeNewest,
  rememberElements,
  setRoomElements,
  unsentElements,
} from "./whiteboard-elements";

const el = (id: string, version: number, versionNonce = 0, isDeleted = false) => ({
  id,
  version,
  versionNonce,
  isDeleted,
});

describe("isNewerElement", () => {
  it("takes the higher version, then the lower nonce", () => {
    expect(isNewerElement(el("a", 2), undefined)).toBe(true);
    expect(isNewerElement(el("a", 3), el("a", 2))).toBe(true);
    expect(isNewerElement(el("a", 2), el("a", 3))).toBe(false);
    expect(isNewerElement(el("a", 2, 1), el("a", 2, 5))).toBe(true);
    expect(isNewerElement(el("a", 2, 5), el("a", 2, 1))).toBe(false);
    expect(isNewerElement(el("a", 2, 5), el("a", 2, 5))).toBe(false);
  });
});

describe("mergeNewest", () => {
  it("keeps the newest copy of each element, whatever order they come in", () => {
    const merged = mergeNewest([el("a", 3), el("b", 1), el("a", 5), el("a", 4)]);
    expect([...merged.values()]).toEqual([el("a", 5), el("b", 1)]);
  });

  it("merges into what's there, never replacing a newer copy", () => {
    const pending = mergeNewest([el("a", 5), el("b", 2, 0, true)]);
    mergeNewest([el("a", 4), el("b", 3), el("c", 1)], pending);
    expect(pending.get("a")).toEqual(el("a", 5));
    expect(pending.get("b")).toEqual(el("b", 3));
    expect(pending.get("c")).toEqual(el("c", 1));
  });
});

/**
 * The browser's side of syncing, as whiteboard-canvas.tsx does it: what the room is known to
 * have, and what gets sent.
 */
function browser(scene: ElementVersion[]) {
  const known: KnownVersions = new Map();
  return {
    known,
    scene,
    /** Sends what the room doesn't have, and assumes it arrives (there's no acknowledgement). */
    flush() {
      const sent = unsentElements(scene, known);
      rememberElements(known, sent);
      return sent;
    },
  };
}

describe("resending after a reconnect", () => {
  it("resends an edit sent into a connection that died before it reached the room", () => {
    const room = [el("a", 1), el("b", 1)];
    const me = browser([el("a", 1), el("b", 1)]);
    setRoomElements(me.known, room);
    expect(me.flush()).toEqual([]);

    me.scene[0] = el("a", 2);
    // Sent, but the socket was half-open: the room never got it.
    expect(me.flush()).toEqual([el("a", 2)]);
    expect(me.flush()).toEqual([]);

    // Reconnected: the room still has version 1.
    setRoomElements(me.known, room);
    expect(me.flush()).toEqual([el("a", 2)]);
  });

  it("resends a new element the room never got", () => {
    const me = browser([el("a", 1)]);
    setRoomElements(me.known, []);
    me.flush();
    me.scene.push(el("new", 1));
    me.flush();
    setRoomElements(me.known, [el("a", 1)]);
    expect(me.flush()).toEqual([el("new", 1)]);
  });

  it("doesn't resend what the room has, or anything older than its copy", () => {
    const me = browser([el("a", 4), el("b", 2, 7)]);
    // A teammate deleted `a` after this browser's version, and won the tie on `b`.
    const room = [el("a", 5, 0, true), el("b", 2, 3)];
    setRoomElements(me.known, room);
    expect(me.flush()).toEqual([]);
  });

  it("resends a copy that wins the tie the room's lost (the room would take it)", () => {
    const me = browser([el("a", 2, 1)]);
    setRoomElements(me.known, [el("a", 2, 9)]);
    expect(me.flush()).toEqual([el("a", 2, 1)]);
  });

  it("knows exactly what the room has after a snapshot, not the most it was ever told", () => {
    const known: KnownVersions = new Map();
    rememberElements(known, [el("a", 7), el("gone", 3)]);
    setRoomElements(known, [el("a", 5), el("b", 1)]);
    expect([...known]).toEqual([
      ["a", {version: 5, versionNonce: 0}],
      ["b", {version: 1, versionNonce: 0}],
    ]);
  });

  it("only raises what's known from teammates' changes", () => {
    const known: KnownVersions = new Map();
    rememberElements(known, [el("a", 5)]);
    rememberElements(known, [el("a", 3)]);
    expect(known.get("a")).toEqual({version: 5, versionNonce: 0});
  });
});
