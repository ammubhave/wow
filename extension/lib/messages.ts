/**
 * Messages to the background (service worker), which owns signing in (the OAuth tokens) and
 * knows which puzzle a page is for. Pages and the content script ask it with `ask`.
 */

/** Who is signed in to the extension (from the OAuth ID token). */
export type ExtensionUser = {id: string; name: string; email: string | null; image: string | null};

/** A page that is a puzzle in your default workspace. */
export type PuzzleMatch = {workspaceSlug: string; puzzleId: string; name: string};

export type Request =
  | {type: "getAccessToken"}
  | {type: "signIn"}
  | {type: "signOut"}
  | {type: "matchUrl"; url: string}
  | {type: "puzzlesChanged"};

export type Response<R extends Request> = R extends {type: "getAccessToken"}
  ? {token: string; expiresAt: number; user: ExtensionUser} | null
  : R extends {type: "signIn"}
    ? {user: ExtensionUser}
    : R extends {type: "matchUrl"}
      ? PuzzleMatch | null
      : null;

/**
 * How a listener answers that it failed. Listeners answer with `sendResponse` (and `return true`
 * while they work), not a returned promise, which Chrome only takes from 148: a failure has to be
 * an answer too.
 */
export type ErrorResponse = {error: string};

export const errorResponse = (error: unknown): ErrorResponse => ({
  error: error instanceof Error ? error.message : String(error),
});

const isErrorResponse = (response: unknown): response is ErrorResponse =>
  typeof response === "object" &&
  response !== null &&
  "error" in response &&
  typeof response.error === "string";

/** Asks the background; rejects with its error if it failed. */
export async function ask<R extends Request>(request: R): Promise<Response<R>> {
  const response: Response<R> | ErrorResponse = await browser.runtime.sendMessage(request);
  if (isErrorResponse(response)) throw new Error(response.error);
  return response;
}

/** Messages to a tab's content script. */
export type TabMessage =
  /** Look again whether the page is a puzzle (one was just added or changed). */
  | {type: "recheck"}
  /** Show the sidebar, expanded. */
  | {type: "expand"}
  /** The page's puzzle name, as best it can tell, and its URL: answers `{title, url}`. */
  | {type: "pageInfo"}
  /** The puzzle whose sidebar is open (not collapsed) on the page: answers `{puzzleId}` or null. */
  | {type: "sidebarShown"};

/** Messages from the sidebar (in its iframe) to the content script that hosts it. */
export type SidebarMessage =
  | {source: "wow-sidebar"; type: "collapse"}
  /** Loaded: send what the page says (a `huntSolve`). */
  | {source: "wow-sidebar"; type: "ready"}
  /** Whether it's offering to mark the puzzle solved (the collapsed tab shows a dot when it is). */
  | {source: "wow-sidebar"; type: "solveOffer"; shown: boolean};

/**
 * From the content script to the sidebar: the answer the hunt's page says the puzzle was solved
 * with (lib/hunt-solve.ts), or null. Sent when the sidebar is ready and whenever it changes.
 *
 * `nonce` is the one the content script put in the sidebar's URL: the sidebar takes messages
 * only with it, so a page that frames sidebar.html itself can't pass for the content script.
 */
export type PageMessage = {
  source: "wow-page";
  type: "huntSolve";
  nonce: string;
  answer: string | null;
};
