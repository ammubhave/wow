import {z} from "zod";

import {m} from "@/paraglide/messages";

/**
 * `?redirectTo=` on the auth pages: where to go once signed in. Only same-origin paths are kept, so a
 * crafted link can't bounce someone to another site.
 */
export const redirectToSearch = z.object({
  redirectTo: z
    .string()
    .optional()
    .transform(value =>
      value?.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\")
        ? value
        : "/workspaces"
    ),
});

/**
 * Whether `redirectTo` is a server path rather than a page: the OAuth authorization endpoint, which
 * /oauth/login sends people back to after signing in. The router can't go there, the browser must.
 */
export const leavesApp = (redirectTo: string) => redirectTo.startsWith("/api/");

/** Passes `redirectTo` on to another auth page's link, leaving the default out of the URL. */
export function keepRedirect(redirectTo: string) {
  return redirectTo === "/workspaces" ? {} : {redirectTo};
}

/**
 * The login page's search: `redirectTo`, plus the `?error=` code better-auth appends when a Google
 * sign-in fails after the consent screen.
 */
export const loginSearch = redirectToSearch.extend({error: z.string().optional()});

/** A Google sign-in failure (better-auth's `?error=` code), as a message for the login page. */
export function socialSignInErrorMessage(code: string) {
  if (code === "account_not_linked") {
    return m.core_lib_auth_account_not_linked();
  }
  return m.core_lib_auth_google_failed();
}

/** better-auth's error codes people can meet, in the app's language (the library's text is English). */
const AUTH_ERROR_MESSAGES: Record<string, () => string> = {
  USER_NOT_FOUND: m.core_lib_auth_code_user_not_found,
  INVALID_PASSWORD: m.core_lib_auth_code_invalid_password,
  INVALID_EMAIL: m.core_lib_auth_code_invalid_email,
  INVALID_EMAIL_OR_PASSWORD: m.core_lib_auth_code_invalid_email_or_password,
  INVALID_TOKEN: m.core_lib_auth_code_invalid_token,
  TOKEN_EXPIRED: m.core_lib_auth_code_token_expired,
  EMAIL_NOT_VERIFIED: m.core_lib_auth_code_email_not_verified,
  PASSWORD_TOO_LONG: m.core_lib_auth_code_password_too_long,
  USER_ALREADY_EXISTS: m.core_lib_auth_code_user_already_exists,
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: m.core_lib_auth_code_user_already_exists_use_another_email,
  CREDENTIAL_ACCOUNT_NOT_FOUND: m.core_lib_auth_code_credential_account_not_found,
  SESSION_EXPIRED: m.core_lib_auth_code_session_expired,
  FAILED_TO_UNLINK_LAST_ACCOUNT: m.core_lib_auth_code_failed_to_unlink_last_account,
  ACCOUNT_NOT_FOUND: m.core_lib_auth_code_account_not_found,
  EMAIL_ALREADY_VERIFIED: m.core_lib_auth_code_email_already_verified,
  SOCIAL_ACCOUNT_ALREADY_LINKED: m.core_lib_auth_code_social_account_already_linked,
  LINKED_ACCOUNT_ALREADY_EXISTS: m.core_lib_auth_code_linked_account_already_exists,
  PASSWORD_ALREADY_SET: m.core_lib_auth_code_password_already_set,
};

/** A better-auth error, as a message to show beside the form. */
export function authErrorMessage(
  error:
    | {status?: number; code?: string | undefined; message?: string | undefined}
    | null
    | undefined,
  fallback: string
) {
  if (error?.status === 429) return m.core_lib_auth_too_many_attempts();
  // The API's own input checks ("[body.email] Invalid email address; …") aren't for people.
  if (error?.message?.includes("[body.")) return m.core_lib_auth_check_fields();
  if (error?.code === "PASSWORD_TOO_SHORT" || error?.message === "Password too short") {
    return m.core_lib_auth_password_short();
  }
  const known = error?.code ? AUTH_ERROR_MESSAGES[error.code] : undefined;
  if (known) return known();
  return error?.message || fallback;
}
