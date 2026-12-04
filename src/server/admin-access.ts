import {ORPCError, os} from "@orpc/server";

import {auth} from "@/lib/auth";

import {getHeadersSession} from "./request-session";
import type {Session} from "./router/base";

/**
 * WOW's admins, as Better Auth's admin plugin decides them (the ADMIN_USER_IDS secret, or an
 * account an admin gave the admin role; see admin() in auth.ts). By account id, not email address,
 * so registering someone's address gets nobody in. Someone an admin is logged in as (impersonating)
 * is checked as themselves.
 */
export const isAdminUser = async (user: Session["user"]) =>
  (
    await auth.api.userHasPermission({
      body: {userId: user.id, permissions: {user: ["impersonate"]}},
    })
  ).success;

/** For procedures only admins may call: everyone else gets FORBIDDEN. */
export const adminOnly = os.$context<{session: Session}>().middleware(async ({context, next}) => {
  if (!(await isAdminUser(context.session.user))) {
    throw new ORPCError("FORBIDDEN");
  }
  return next();
});

/** Whether the request comes from an admin (false when signed out). */
export const isAdminRequest = async (headers: Headers) => {
  const session = await getHeadersSession(headers);
  if (!session) return false;
  return await isAdminUser(session.user);
};
