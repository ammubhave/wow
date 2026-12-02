import {describe, expect, it} from "vite-plus/test";

import {AUTO_FOCUS, focusedTile, settleFocus} from "./focus";

const camera = (key: string) => ({key, isScreen: false});
const screen = (key: string) => ({key, isScreen: true});

describe("focusedTile", () => {
  it("shows the grid when nobody's sharing and nothing's picked", () => {
    expect(focusedTile([camera("a"), camera("b")], AUTO_FOCUS)).toBeNull();
    expect(focusedTile([], AUTO_FOCUS)).toBeNull();
  });

  it("focuses a shared screen by itself", () => {
    expect(focusedTile([camera("a"), screen("b"), screen("c")], AUTO_FOCUS)).toBe("b");
  });

  it("keeps what you picked, even when a screen is shared", () => {
    expect(focusedTile([camera("a"), screen("b")], {kind: "tile", key: "a"})).toBe("a");
    expect(focusedTile([camera("a"), screen("b")], {kind: "grid"})).toBeNull();
  });

  it("goes back to automatic when the picked tile goes away", () => {
    const tiles = [camera("a"), screen("b")];
    expect(focusedTile(tiles, {kind: "tile", key: "gone"})).toBe("b");
    expect(settleFocus(tiles, {kind: "tile", key: "gone"})).toEqual(AUTO_FOCUS);
    const picked = {kind: "tile", key: "a"} as const;
    expect(settleFocus(tiles, picked)).toBe(picked);
    expect(settleFocus(tiles, {kind: "grid"})).toEqual({kind: "grid"});
  });
});
