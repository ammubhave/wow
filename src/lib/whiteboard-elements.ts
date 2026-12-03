/**
 * How the whiteboard decides between two copies of the same Excalidraw element, shared by the
 * room (which stores the winner) and the browser (which tracks what the room has). It's
 * Excalidraw's own reconciliation rule, so both sides always pick the same copy.
 */

/** The fields of an element that decide which of two copies wins. */
export type ElementVersion = {id: string; version: number; versionNonce: number};

/** Whether `incoming` replaces `current`: the higher `version` wins, ties to the lower `versionNonce`. */
export function isNewerElement(
  incoming: Pick<ElementVersion, "version" | "versionNonce">,
  current: Pick<ElementVersion, "version" | "versionNonce"> | undefined
) {
  if (!current) return true;
  if (incoming.version !== current.version) return incoming.version > current.version;
  return incoming.versionNonce < current.versionNonce;
}

/**
 * Adds `elements` to `into`, keeping one copy of each element, the newest. A message carrying the
 * same element twice would otherwise have its older copy written over the newer one.
 */
export function mergeNewest<T extends ElementVersion>(
  elements: Iterable<T>,
  into = new Map<string, T>()
) {
  for (const element of elements) {
    if (isNewerElement(element, into.get(element.id))) into.set(element.id, element);
  }
  return into;
}

/** What the room has, per element id (only the fields that decide which copy wins). */
export type KnownVersions = Map<string, Pick<ElementVersion, "version" | "versionNonce">>;

/** Records that the room has `elements`, wherever they're newer than what it was known to have. */
export function rememberElements(known: KnownVersions, elements: Iterable<ElementVersion>) {
  for (const {id, version, versionNonce} of elements) {
    if (isNewerElement({version, versionNonce}, known.get(id))) {
      known.set(id, {version, versionNonce});
    }
  }
}

/**
 * Records that the room has exactly `snapshot` (its full state, sent on every connect). Not merged
 * with what was known before: an edit sent into a connection that was already dying never reached
 * the room, and must count as unsent so it goes out again.
 */
export function setRoomElements(known: KnownVersions, snapshot: Iterable<ElementVersion>) {
  known.clear();
  rememberElements(known, snapshot);
}

/** The elements the room doesn't have yet (its copy is older, or it has none). */
export function unsentElements<T extends ElementVersion>(
  elements: readonly T[],
  known: KnownVersions
) {
  return elements.filter(element => isNewerElement(element, known.get(element.id)));
}
