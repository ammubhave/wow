import {m} from "../paraglide/messages";

/** The shared account a deleted person's activity moves to (src/lib/auth.ts), so history survives. */
export const DELETED_USER_ID = "deleted-user";

/** A user as shown: the deleted-user stand-in takes its name in the reader's language. */
export function displayUser<T extends {id: string; name: string}>(user: T): T;
export function displayUser<T extends {id: string; name: string}>(user: T | null): T | null;
export function displayUser<T extends {id: string; name: string}>(user: T | null) {
  if (!user || user.id !== DELETED_USER_ID) return user;
  return {...user, name: m.core_lib_deleted_user()};
}
