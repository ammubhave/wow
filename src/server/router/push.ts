import {and, eq, gt, isNull, or} from "drizzle-orm";
import {z} from "zod";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {getLocale} from "@/paraglide/runtime";
import {PUSH_KINDS, type PushKind} from "@/server/notifications";

import type {Session} from "../request-session";
import {procedure} from "./base";

/**
 * The browsers' push services. WOW sends to a subscription's endpoint, so only these are accepted:
 * otherwise anyone could have WOW send requests wherever they liked.
 */
const PUSH_SERVICE_HOSTS = [
  // Chrome and other Chromium browsers: fcm.googleapis.com, or jmt17.google.com for Chromium's
  // own builds.
  /^fcm\.googleapis\.com$/,
  /^[\w-]+\.google\.com$/,
  /^([\w-]+\.)*push\.services\.mozilla\.com$/, // Firefox
  /^([\w-]+\.)*push\.apple\.com$/, // Safari (macOS, and iOS home-screen apps)
  /^([\w-]+\.)*notify\.windows\.com$/, // Edge on Windows
];

const isPushService = (endpoint: string) => {
  const url = URL.parse(endpoint);
  return url?.protocol === "https:" && PUSH_SERVICE_HOSTS.some(host => host.test(url.hostname));
};

const base64Url = z.string().regex(/^[\w-]+$/);

/**
 * The sign-in a subscription belongs to: the website's session. (The Chrome extension's OAuth
 * tokens have no session row; it never subscribes, but if it did, the subscription would be
 * treated like one from before sessions were kept.)
 */
const sessionIdOf = (session: Session["session"]) =>
  session.id.startsWith("oauth:") ? null : session.id;

/** Web Push: the devices that get your notifications when WOW isn't open (src/server/push.ts). */
export const pushRouter = {
  /**
   * Turns on (or updates) push for this device, for the kinds of notification it wants. A device
   * someone else signed in on before moves to you. It lasts as long as this sign-in does.
   */
  subscribe: procedure
    .input(
      z.object({
        endpoint: z.string().max(2048).refine(isPushService, "Not a browser push service."),
        p256dh: base64Url.max(128),
        auth: base64Url.max(64),
        kinds: z.enum(PUSH_KINDS).array().max(PUSH_KINDS.length),
      })
    )
    .handler(async ({context, input}) => {
      const values = {
        userId: context.session.user.id,
        sessionId: sessionIdOf(context.session.session),
        p256dh: input.p256dh,
        auth: input.auth,
        kinds: [...new Set(input.kinds)],
        // The language this device's app is in (its request's): what's pushed to it is in it.
        locale: getLocale(),
      };
      await db
        .insert(schema.pushSubscription)
        .values({endpoint: input.endpoint, ...values})
        .onConflictDoUpdate({
          target: schema.pushSubscription.endpoint,
          set: {...values, updatedAt: new Date()},
        });
    }),

  /**
   * What a device of yours gets pushed (null if nothing: not subscribed, someone else's, or its
   * sign-in has ended). The Chrome extension asks about its own browser's subscription, so it
   * doesn't notify you of @mentions push already brings; the website asks so it doesn't show
   * whoever signed in before you as "on" for you. `current`: it belongs to this sign-in (if not,
   * the website saves it again, to move it here).
   */
  status: procedure
    .input(z.object({endpoint: z.string().max(2048)}))
    .handler(async ({context, input}) => {
      const subscription = await db
        .select({
          kinds: schema.pushSubscription.kinds,
          sessionId: schema.pushSubscription.sessionId,
        })
        .from(schema.pushSubscription)
        .leftJoin(schema.session, eq(schema.session.id, schema.pushSubscription.sessionId))
        .where(
          and(
            eq(schema.pushSubscription.endpoint, input.endpoint),
            eq(schema.pushSubscription.userId, context.session.user.id),
            // Only while its sign-in lasts, as for sending (src/server/push.ts).
            or(isNull(schema.pushSubscription.sessionId), gt(schema.session.expiresAt, new Date()))
          )
        )
        .get();
      if (!subscription) return null;
      return {
        kinds: subscription.kinds.filter((kind): kind is PushKind =>
          PUSH_KINDS.some(known => known === kind)
        ),
        current: subscription.sessionId === sessionIdOf(context.session.session),
      };
    }),

  /** Turns off push for this device. */
  unsubscribe: procedure
    .input(z.object({endpoint: z.string().max(2048)}))
    .handler(async ({context, input}) => {
      await db
        .delete(schema.pushSubscription)
        .where(
          and(
            eq(schema.pushSubscription.endpoint, input.endpoint),
            eq(schema.pushSubscription.userId, context.session.user.id)
          )
        );
    }),
};
