import {ORPCError} from "@orpc/client";

/** The server refuses every signed-in call this way once the session is gone (see base.ts). */
export const isSignedOutError = (error: unknown) =>
  error instanceof ORPCError && error.code === "UNAUTHORIZED";

let leaving = false;

/**
 * Signing out on purpose: the calls refused between the sign-out and the navigation away mustn't
 * reload the page out from under the sign-out's own cleanup.
 */
export function signingOut() {
  leaving = true;
}

/** Signed in again in this tab (the login page doesn't reload it): a later sign-out elsewhere counts. */
export function signedIn() {
  leaving = false;
}

/**
 * A page for signed-in people whose session has ended (signed out in another tab, cookies cleared,
 * the session revoked) goes to the login page, which brings them back here once they sign in.
 * Left alone, the page would stay up with every call refused and every socket turned away, retrying
 * forever while looking like it works.
 *
 * A full load rather than a navigation, so the sockets, queries and caches the tab held for the old
 * session go with it. Only from pages under the signed-in layout: public pages may call signed-in
 * procedures on purpose and handle the refusal themselves.
 */
export function leaveSignedOutPage(onSignedInPage: boolean) {
  if (leaving || !onSignedInPage || typeof window === "undefined") return;
  leaving = true;
  // A path, as the login page only goes back to those (see redirectToSearch).
  const {pathname, search, hash} = window.location;
  const login = new URL("/login", window.location.origin);
  login.searchParams.set("redirectTo", pathname + search + hash);
  window.location.assign(login.href);
}
