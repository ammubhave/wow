/**
 * Matching a web page to a puzzle by its link (the Chrome extension: on a hunt's page for one of
 * your puzzles, it shows that puzzle). Links are compared loosely, as people paste them: the
 * scheme, a "www.", the case of the host, a trailing slash or index page, an anchor and the order
 * of query parameters don't matter. A puzzle linked without a query also matches the page with
 * one (hunt sites add tracking or state parameters), but not the other way round.
 *
 * Some hunt sites route in the fragment ("#/puzzle/3", "#!/puzzle/3"): every puzzle has the same
 * path, so there the fragment is the route, and counts like the query does.
 */

/**
 * A link as compared: host, path, sorted query and the route in its fragment ("" for none, or a
 * plain anchor), or null for something that isn't a web link.
 */
export function puzzleUrlKey(link: string): {base: string; query: string; route: string} | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const port = url.port ? `:${url.port}` : "";
  const path = url.pathname.replace(/\/index\.html?$/i, "/").replace(/\/+$/, "") || "/";
  const params = [...url.searchParams.entries()].toSorted(([a, x], [b, y]) =>
    a === b ? x.localeCompare(y) : a.localeCompare(b)
  );
  return {
    base: `${host}${port}${path}`,
    query: new URLSearchParams(params).toString(),
    route: fragmentRoute(url.hash),
  };
}

/** The route in a fragment that is one ("#/a/b/" and "#!/a/b" are "/a/b"), else "". */
function fragmentRoute(hash: string) {
  if (!hash.startsWith("#/") && !hash.startsWith("#!")) return "";
  const route = hash.slice(hash.startsWith("#!") ? 2 : 1).replace(/\/+$/, "");
  return route === "" || route.startsWith("/") ? route : `/${route}`;
}

/**
 * The puzzle a page is for, among `puzzles` (by link). A link's query and route each have to be
 * the page's, or absent; the most exact link wins (same route first, then same query), the first
 * of equals. Undefined when none matches.
 */
export function findPuzzleForUrl<T extends {link: string | null}>(
  pageUrl: string,
  puzzles: readonly T[]
): T | undefined {
  const page = puzzleUrlKey(pageUrl);
  if (!page) return undefined;
  let best: T | undefined;
  let bestScore = -1;
  for (const puzzle of puzzles) {
    const key = puzzle.link ? puzzleUrlKey(puzzle.link) : null;
    if (!key || key.base !== page.base) continue;
    if (key.route && key.route !== page.route) continue;
    if (key.query && key.query !== page.query) continue;
    const score = (key.route === page.route ? 2 : 0) + (key.query === page.query ? 1 : 0);
    if (score > bestScore) {
      best = puzzle;
      bestScore = score;
    }
  }
  return best;
}
