/**
 * Renaming and deleting tags in Settings › Tags carries over to the puzzles that have them: the
 * save sends `tagChanges`, old name → new name (or null when deleted), and the server rewrites each
 * puzzle's tags in the same batch (src/server/router/workspaces.ts). This is that rewrite, for the
 * optimistic state and the tests; the server does the same in SQL.
 */
export type TagChanges = Record<string, string | null>;

/** `tags` with renamed ones renamed and deleted ones dropped, first occurrence kept on a clash. */
export function applyTagChanges(tags: string[], changes: TagChanges): string[] {
  const result: string[] = [];
  for (const tag of tags) {
    const next = Object.hasOwn(changes, tag) ? changes[tag] : tag;
    if (next !== null && next !== undefined && !result.includes(next)) result.push(next);
  }
  return result;
}

/**
 * The changes a Settings save makes: each row remembers the tag it started as (`from`, null for an
 * added row), so a row edited in place is a rename, and `removed` (the `from` of each row removed)
 * are deletes. Only rows the form had count: a tag a teammate added meanwhile is left alone. A name
 * that's still a tag of its own (a row kept as it was, or added with that name) isn't renamed or
 * deleted on the puzzles.
 */
export function tagChangesFrom(
  rows: {name: string; from: string | null}[],
  removed: (string | null)[]
): TagChanges {
  const stays = new Set(
    rows
      .filter(row => row.name !== "" && (row.from === null || row.from === row.name))
      .map(row => row.name)
  );
  const changes: TagChanges = {};
  for (const row of rows) {
    if (row.from === null || row.from === row.name || stays.has(row.from)) continue;
    // A row emptied out is a delete too (blank rows aren't tags).
    changes[row.from] = row.name === "" ? null : row.name;
  }
  for (const tag of removed) {
    if (tag !== null && !stays.has(tag) && !Object.hasOwn(changes, tag)) changes[tag] = null;
  }
  return changes;
}

/**
 * A puzzle's tags after an edit in a tag picker that went from `before` to `after`, applied to its
 * `latest` tags: only the tags this edit added or removed change, so a tag a teammate added or
 * removed since the picker opened isn't undone.
 */
export function applyTagEdit(latest: string[], before: string[], after: string[]): string[] {
  const removed = new Set(before.filter(tag => !after.includes(tag)));
  const added = after.filter(tag => !before.includes(tag) && !latest.includes(tag));
  return [...latest.filter(tag => !removed.has(tag)), ...added];
}
