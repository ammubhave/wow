import {env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep} from "cloudflare:workers";
import {and, eq, gt, sql} from "drizzle-orm";
import PostalMime from "postal-mime";
import {v7 as uuidv7} from "uuid";
import {z} from "zod";

import {htmlToText, previewOf, slugOfAddress} from "@/lib/contact-email";
import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {m} from "@/paraglide/messages";
import {fetchDiscord, postDiscordMessage} from "@/server/do/discord-client";
import {isSenderVerified, NOTIFY_WINDOW_MS, shouldNotify} from "@/server/email-auth";
import {NotificationService} from "@/server/router/services/notification";

/**
 * Emails to a workspace's contact address, `<slug>@wafflehaus.io` (Cloudflare Email Routing sends
 * them to the Worker's `email` handler). The handler only checks the address and keeps the message
 * as received; InboundEmailWorkflow then saves it to the workspace's Inbox, notifies the team
 * (like an announcement) and posts it to the team's Discord #email-updates channel, if there is
 * one, retrying each step that fails.
 *
 * Anyone can send to the address, under any From. Every email is kept, but one whose sender
 * Cloudflare couldn't verify is marked as such wherever it shows (src/server/email-auth.ts), and a
 * sender (or unverified senders together) can only notify the team so often: past that, emails
 * are only in the Inbox.
 */
export type InboundEmailParams = {
  /** The email's id, and its workflow instance's. */
  emailId: string;
  workspaceId: string;
  /** The message as received, in R2. */
  rawKey: string;
  receivedAt: number;
};

/** Bigger than any announcement needs to be; hunt emails are text. */
const MAX_RAW_BYTES = 10 * 1024 * 1024;
const MAX_TEXT = 100_000;
const MAX_HTML = 500_000;
const DISCORD_CHANNEL = "email-updates";

/**
 * Takes in an email: refuses one for no workspace (the sender gets it back), keeps it, and starts
 * the workflow. Anything failing here throws, so the sending server tries again later.
 */
export async function receiveEmail(message: ForwardableEmailMessage) {
  const slug = slugOfAddress(message.to);
  const workspace = await db
    .select({id: schema.organization.id, archivedAt: schema.organization.archivedAt})
    .from(schema.organization)
    .where(sql`lower(${schema.organization.slug}) = ${slug}`)
    .get();
  if (!workspace) {
    message.setReject(m.core_server_email_reject_no_workspace());
    return;
  }
  if (workspace.archivedAt) {
    message.setReject(m.core_server_email_reject_archived());
    return;
  }
  if (message.rawSize > MAX_RAW_BYTES) {
    message.setReject(m.core_server_email_reject_too_big({mb: 10}));
    return;
  }
  const emailId = uuidv7();
  const rawKey = `emails/${workspace.id}/${emailId}.eml`;
  // R2 needs the length up front, which a stream doesn't give.
  await env.R2.put(rawKey, await new Response(message.raw).arrayBuffer(), {
    httpMetadata: {contentType: "message/rfc822"},
  });
  await env.INBOUND_EMAIL_WORKFLOW.create({
    id: emailId,
    params: {emailId, workspaceId: workspace.id, rawKey, receivedAt: Date.now()},
  });
}

const RETRIES = {
  retries: {limit: 6, delay: "10 seconds", backoff: "exponential"},
  timeout: "1 minute",
} as const;

export class InboundEmailWorkflow extends WorkflowEntrypoint<Env, InboundEmailParams> {
  async run(event: WorkflowEvent<InboundEmailParams>, step: WorkflowStep) {
    const email = await step.do("save to the inbox", RETRIES, () => save(event.payload));
    // Decided once (a step's result is kept), so a retry of what follows doesn't change its mind.
    // Instances saved before senders were checked have no `verified`: they notify as before.
    const notify =
      email.verified === undefined ||
      (await step.do("check the sender's limit", RETRIES, () =>
        withinNotifyLimit(event.payload, email.fromAddress ?? "", email.verified ?? false)
      ));
    if (!notify) {
      console.warn(
        `Email ${event.payload.emailId} to workspace ${event.payload.workspaceId}: its sender is over the notification limit, so it's only in the Inbox`
      );
      return;
    }
    await step.do("notify the team", RETRIES, () =>
      new NotificationService().broadcast(event.payload.workspaceId, {
        type: "email",
        emailId: event.payload.emailId,
        from: email.from,
        subject: email.subject,
        preview: email.preview,
        ...(email.verified === false && {unverified: true}),
      })
    );
    await step.do("post to Discord", RETRIES, () =>
      postToDiscord(event.payload.workspaceId, email)
    );
  }
}

type Saved = {
  from: string;
  subject: string | null;
  preview: string;
  text: string;
  /** Missing in instances that saved their email before senders were checked. */
  fromAddress?: string;
  verified?: boolean;
};

/** Parses the email and adds it to the inbox (once: a retry finds it there). */
async function save({
  emailId,
  workspaceId,
  rawKey,
  receivedAt,
}: InboundEmailParams): Promise<Saved> {
  const object = await env.R2.get(rawKey);
  if (!object) throw new Error(`The email ${emailId} isn't in R2 (${rawKey})`);
  const parsed = await PostalMime.parse(await object.arrayBuffer());
  const html = parsed.html?.slice(0, MAX_HTML) || null;
  const text = (parsed.text?.trim() || (html ? htmlToText(html) : "")).slice(0, MAX_TEXT);
  const fromAddress = parsed.from?.address || parsed.sender?.address || "unknown";
  const fromName = parsed.from?.name || null;
  const senderVerified = isSenderVerified(parsed.headers, fromAddress);
  await db
    .insert(schema.workspaceEmail)
    .values({
      id: emailId,
      workspaceId,
      receivedAt: new Date(receivedAt),
      fromAddress,
      fromName,
      senderVerified,
      subject: parsed.subject?.trim() || null,
      text: text || null,
      html,
      attachments: parsed.attachments.map(attachment => ({
        filename: attachment.filename,
        mimeType: attachment.mimeType,
        size:
          typeof attachment.content === "string"
            ? attachment.content.length
            : attachment.content.byteLength,
      })),
      rawKey,
    })
    .onConflictDoNothing();
  return {
    from: fromName ?? fromAddress,
    subject: parsed.subject?.trim() || null,
    preview: previewOf(text),
    text,
    fromAddress,
    verified: senderVerified,
  };
}

/**
 * Whether this email may notify the team: counts the emails in the hour before it (by when they
 * arrived, ties broken by id, so every email sees the same ones however often this runs) from the
 * same sender, and from unverified senders. Emails over the limit are saved all the same.
 */
export async function withinNotifyLimit(
  {
    emailId,
    workspaceId,
    receivedAt,
  }: Pick<InboundEmailParams, "emailId" | "workspaceId" | "receivedAt">,
  fromAddress: string,
  verified: boolean
) {
  const e = schema.workspaceEmail;
  const earlier = await db
    .select({
      fromSender:
        sql<number>`coalesce(sum(lower(${e.fromAddress}) = lower(${fromAddress})), 0)`.mapWith(
          Number
        ),
      unverified: sql<number>`coalesce(sum(${e.senderVerified} = 0), 0)`.mapWith(Number),
    })
    .from(e)
    .where(
      and(
        eq(e.workspaceId, workspaceId),
        gt(e.receivedAt, new Date(receivedAt - NOTIFY_WINDOW_MS)),
        sql`(${e.receivedAt}, ${e.id}) < (${receivedAt}, ${emailId})`
      )
    )
    .get();
  return shouldNotify({
    verified,
    earlierFromSender: earlier?.fromSender ?? 0,
    earlierUnverified: earlier?.unverified ?? 0,
  });
}

/** `text`, cut to `max` characters (ending in "…" when cut). */
const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

const channelsSchema = z.array(z.object({id: z.string(), type: z.number(), name: z.string()}));

/**
 * Posts the email to the team's #email-updates Discord channel, as WOW always has. Teams without
 * Discord, or without that channel, just have it in WOW.
 */
async function postToDiscord(workspaceId: string, email: Saved) {
  if (!env.DISCORD_BOT_TOKEN) return;
  const workspace = await db
    .select({guildId: schema.organization.discordGuildId})
    .from(schema.organization)
    .where(eq(schema.organization.id, workspaceId))
    .get();
  if (!workspace?.guildId) return;
  const channels = await fetchDiscord(`/guilds/${workspace.guildId}/channels`);
  // The bot was removed from the server, say: nothing to post to.
  if (channels.status === 403 || channels.status === 404) return;
  if (!channels.ok) throw new Error(`Discord didn't list the channels (${channels.status})`);
  const channel = channelsSchema
    .parse(await channels.json())
    .find(c => c.type === 0 && c.name === DISCORD_CHANNEL);
  if (!channel) return;
  // Long subjects and sender names are cut short, so the email's text still shows; the whole post is
  // cut to Discord's limit (and pings nobody) in postDiscordMessage.
  const from = clip(email.from, 256);
  const fromLine =
    email.verified === false
      ? m.core_server_email_discord_from_unverified({from})
      : m.core_server_email_discord_from({from});
  const heading = `**${clip(email.subject ?? m.core_server_email_no_subject(), 256)}**\n${fromLine}\n\n`;
  const posted = await postDiscordMessage(channel.id, heading + email.text);
  if (posted.status === 403 || posted.status === 404) return;
  if (!posted.ok) throw new Error(`Discord didn't take the message (${posted.status})`);
}
