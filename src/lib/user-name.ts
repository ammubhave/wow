import {z} from "zod";

import {m} from "@/paraglide/messages";

/**
 * Names nobody may go by: the chat bot's (Eggö) and ones that would pass for the site's own. Compared
 * trimmed, in lower case, and with accents composed (an "ö" typed as "o" plus a combining mark
 * counts too).
 */
const RESERVED_NAMES = new Set(["simhunt", "eggö", "admin"]);

/** `name` as it's saved: without spaces at either end. */
export const normalizeUserName = (name: string) => name.trim();

/**
 * Why `name` can't be someone's name, or null if it can. Checked by the sign-up and profile forms,
 * and again by the server (src/lib/auth.ts), which the forms can't stand in for.
 */
export function userNameProblem(name: string): string | null {
  const trimmed = normalizeUserName(name);
  if (!trimmed) return m.pub_signup_name_required();
  if (RESERVED_NAMES.has(trimmed.normalize("NFC").toLowerCase())) {
    return m.pub_signup_name_reserved();
  }
  return null;
}

/** A name field's validator, for the forms. */
export const userNameField = z.string().superRefine((name, ctx) => {
  const problem = userNameProblem(name);
  if (problem) ctx.addIssue({code: "custom", message: problem});
});
