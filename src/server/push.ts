import {env} from "cloudflare:workers";
import {and, eq, inArray} from "drizzle-orm";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {describe, notificationUrl} from "@/lib/notification-text";
import type {PushPayload, WorkspaceNotification} from "@/server/notifications";

import {toAppLocale, withLocale} from "./locale";
import {sendWebPush} from "./web-push";

/** Who to contact about our pushes, if a push service needs to (RFC 8292 `sub`). */
const SUBJECT = "https://www.wafflehaus.io";
/** A notification is stale after this long, so a phone that was off for longer doesn't get it. */
const TTL_SECONDS = 12 * 60 * 60;
/** Push services take about 4 KB; the body is cut well short of that. */
const MAX_BODY = 1000;
/** Pushes in flight at once (a big team's solve goes to everyone). */
const BATCH = 25;

/**
 * The push subscriptions of a workspace's members (or just of `only`), while the sign-in each was
 * turned on in lasts: a device that was signed out (on it, or remotely: "sign out other devices",
 * a password change) mustn't keep getting someone's notifications, nor pass them to whoever signs
 * in on it next. Those whose sign-in has expired are deleted. (A sign-in that's deleted takes its
 * subscriptions with it. Ones from before sign-ins were kept have none, and are used until the
 * device saves its subscription again, which it does on its next visit.)
 */
export async function workspaceSubscriptions(workspaceId: string, only: string[] | null) {
  const rows = await db
    .select({
      id: schema.pushSubscription.id,
      userId: schema.pushSubscription.userId,
      endpoint: schema.pushSubscription.endpoint,
      p256dh: schema.pushSubscription.p256dh,
      auth: schema.pushSubscription.auth,
      kinds: schema.pushSubscription.kinds,
      locale: schema.pushSubscription.locale,
      sessionId: schema.pushSubscription.sessionId,
      sessionExpiresAt: schema.session.expiresAt,
    })
    .from(schema.pushSubscription)
    .innerJoin(
      schema.member,
      and(
        eq(schema.member.userId, schema.pushSubscription.userId),
        eq(schema.member.organizationId, workspaceId)
      )
    )
    .leftJoin(schema.session, eq(schema.session.id, schema.pushSubscription.sessionId))
    .where(only ? inArray(schema.pushSubscription.userId, only) : undefined);
  const now = Date.now();
  const isLive = (row: (typeof rows)[number]) =>
    row.sessionId === null || (row.sessionExpiresAt?.getTime() ?? 0) > now;
  const ended = rows.filter(row => !isLive(row)).map(row => row.id);
  if (ended.length > 0) {
    await db.delete(schema.pushSubscription).where(inArray(schema.pushSubscription.id, ended));
  }
  return rows.filter(isLive);
}

/**
 * Sends a workspace notification as Web Push to the devices of everyone it's for (the people it
 * names, or every member) that chose that kind, except whoever did it. Devices whose subscription
 * has gone (uninstalled, permission withdrawn, or signed out) are forgotten. Does nothing without
 * a VAPID key (local development).
 */
export async function pushNotification(workspaceId: string, notification: WorkspaceNotification) {
  const privateKey = env.VAPID_PRIVATE_KEY;
  const publicKey = env.VITE_PUBLIC_VAPID_KEY;
  if (!privateKey || !publicKey) return;

  // Whoever did it already knows.
  const actor =
    notification.type === "solved" || notification.type === "favorite"
      ? notification.by?.id
      : notification.type === "mention" || notification.type === "swarm"
        ? notification.from.id
        : undefined;
  const only = "toUserIds" in notification ? notification.toUserIds : null;
  if (only?.length === 0) return;

  const [workspace, subscriptions] = await Promise.all([
    db
      .select({slug: schema.organization.slug})
      .from(schema.organization)
      .where(eq(schema.organization.id, workspaceId))
      .get(),
    workspaceSubscriptions(workspaceId, only),
  ]);
  if (!workspace) return;
  const targets = subscriptions.filter(
    s =>
      s.userId !== actor &&
      (notification.type === "driveShareFailed" ||
        // A swarm goes to the devices that take announcements (it's one, about a puzzle).
        s.kinds.includes(notification.type === "swarm" ? "announcement" : notification.type))
  );
  if (targets.length === 0) return;

  // Each device's text in its own language (made once per language).
  const payloads = new Map<string, string>();
  const payloadFor = (locale: string | null) => {
    const key = toAppLocale(locale);
    let payload = payloads.get(key);
    if (payload === undefined) {
      const {title, body} = withLocale(key, () => describe(notification));
      payload = JSON.stringify({
        id: notification.id,
        title,
        body: body.length > MAX_BODY ? `${body.slice(0, MAX_BODY - 1)}…` : body,
        url: notificationUrl(workspace.slug, notification),
        workspace: workspace.slug,
      } satisfies PushPayload);
      payloads.set(key, payload);
    }
    return payload;
  };
  const options = {
    ttl: TTL_SECONDS,
    subject: SUBJECT,
    // A mention is someone waiting on you: phones may hold back the rest to save battery.
    urgency: notification.type === "mention" ? ("high" as const) : ("normal" as const),
  };

  const gone: string[] = [];
  for (let i = 0; i < targets.length; i += BATCH) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- one batch at a time, on purpose (BATCH).
    await Promise.all(
      targets.slice(i, i + BATCH).map(async target => {
        const result = await sendWebPush(
          target,
          payloadFor(target.locale),
          {publicKey, privateKey},
          options
        ).catch((error: unknown) => {
          console.error("Web Push failed", error);
          return "failed" as const;
        });
        if (result === "gone") gone.push(target.id);
      })
    );
  }
  if (gone.length > 0) {
    await db.delete(schema.pushSubscription).where(inArray(schema.pushSubscription.id, gone));
  }
}
