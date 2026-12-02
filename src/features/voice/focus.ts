/** What you've picked to see big in a call's video: nothing yet, the grid, or one tile. */
export type FocusChoice = {kind: "auto"} | {kind: "grid"} | {kind: "tile"; key: string};

export const AUTO_FOCUS: FocusChoice = {kind: "auto"};

/**
 * The tile shown big (null: the grid). A tile you picked stays big while it's there; until you've
 * picked something, a shared screen is (the first, if several), as screens are what people
 * gather round. Picking the grid keeps the grid, screens or not.
 */
export function focusedTile(
  tiles: readonly {key: string; isScreen: boolean}[],
  choice: FocusChoice
): string | null {
  if (choice.kind === "grid") return null;
  if (choice.kind === "tile" && tiles.some(tile => tile.key === choice.key)) return choice.key;
  return tiles.find(tile => tile.isScreen)?.key ?? null;
}

/** The choice to keep: a picked tile that's gone (its camera off, say) goes back to automatic. */
export function settleFocus(tiles: readonly {key: string}[], choice: FocusChoice): FocusChoice {
  return choice.kind === "tile" && !tiles.some(tile => tile.key === choice.key)
    ? AUTO_FOCUS
    : choice;
}
