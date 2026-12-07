import {drizzleAdapter} from "@better-auth/drizzle-adapter/relations-v2";
import {oauthProvider} from "@better-auth/oauth-provider";
import {passkey} from "@better-auth/passkey";
import {APIError, createAuthMiddleware, getSessionFromCtx} from "better-auth/api";
import {betterAuth} from "better-auth/minimal";
import {organization} from "better-auth/plugins";
import {admin, captcha, jwt, lastLoginMethod} from "better-auth/plugins";
import {tanstackStartCookies} from "better-auth/tanstack-start";
import {env} from "cloudflare:workers";
import {and, eq, inArray, ne, sql} from "drizzle-orm";
import {z} from "zod";

import {m} from "../paraglide/messages";
import {getLocale} from "../paraglide/runtime";
import {startDriveAccess} from "../server/drive-access";
import {sendActionEmail} from "../server/email";
import {trackServerEvent} from "../server/posthog";
import {disconnectFromWorkspace} from "../server/removed-member";
import {authRateLimit} from "./auth-rate-limit";
import {avatarKeyPrefix} from "./avatar";
import {db} from "./db";
import * as schema from "./db/schema";
import {DELETED_USER_ID} from "./deleted-user";
import {EXTENSION_CLIENT_ID, EXTENSION_ID} from "./extension";
import {newTourState} from "./tour-state";
import {normalizeUserName, userNameProblem} from "./user-name";
import {workspaceSlugProblem} from "./workspace-slug";

/** The workspaces an account being deleted was in, from before to after (see `user.deleteUser`). */
const workspacesOfDeletedUsers = new Map<
  string,
  {id: string; slug: string; googleFolderId: string | null}[]
>();

/**
 * The workspaces where `userId` is the only owner and someone else is still a member. Deleting
 * their account would leave each with nobody who can manage it. (A workspace they're alone in
 * is fine: nobody is left out.)
 */
export async function workspacesOnlyOwnedBy(userId: string) {
  const owned = await db
    .select({
      id: schema.organization.id,
      name: schema.organization.name,
      teamName: schema.organization.teamName,
    })
    .from(schema.member)
    .innerJoin(schema.organization, eq(schema.member.organizationId, schema.organization.id))
    .where(and(eq(schema.member.userId, userId), eq(schema.member.role, "owner")));
  if (owned.length === 0) return [];
  const others = await db
    .select({workspaceId: schema.member.organizationId, role: schema.member.role})
    .from(schema.member)
    .where(
      and(
        inArray(
          schema.member.organizationId,
          db
            .select({id: schema.member.organizationId})
            .from(schema.member)
            .where(and(eq(schema.member.userId, userId), eq(schema.member.role, "owner")))
        ),
        ne(schema.member.userId, userId)
      )
    );
  return owned.filter(
    workspace =>
      others.some(other => other.workspaceId === workspace.id) &&
      !others.some(other => other.workspaceId === workspace.id && other.role === "owner")
  );
}

/**
 * Moves the team history `from` made (activity entries, guesses, "I helped", time on puzzles) to
 * `to`, so it survives `from`'s account being deleted (those rows cascade with it).
 */
export async function reassignHistory(from: string, to: string) {
  await db
    .update(schema.activityLogEntry)
    .set({userId: to})
    .where(eq(schema.activityLogEntry.userId, from));
  await db
    .update(schema.puzzleGuess)
    .set({createdBy: to})
    .where(eq(schema.puzzleGuess.createdBy, from));
  await db
    .update(schema.puzzleGuess)
    .set({updatedBy: to})
    .where(eq(schema.puzzleGuess.updatedBy, from));
  // Copied rather than moved: `to` may already have a row for the same puzzle (and hour), from
  // someone deleted before. The originals then go with the account.
  await db
    .insert(schema.puzzleContributor)
    .select(
      db
        .select({
          puzzleId: schema.puzzleContributor.puzzleId,
          userId: sql<string>`${to}`.as("userId"),
          createdAt: schema.puzzleContributor.createdAt,
        })
        .from(schema.puzzleContributor)
        .where(eq(schema.puzzleContributor.userId, from))
    )
    .onConflictDoNothing();
  await db
    .insert(schema.puzzleTime)
    .select(
      db
        .select({
          userId: sql<string>`${to}`.as("userId"),
          puzzleId: schema.puzzleTime.puzzleId,
          workspaceId: schema.puzzleTime.workspaceId,
          hour: schema.puzzleTime.hour,
          localHour: schema.puzzleTime.localHour,
          seconds: schema.puzzleTime.seconds,
          updatedAt: schema.puzzleTime.updatedAt,
        })
        .from(schema.puzzleTime)
        .where(eq(schema.puzzleTime.userId, from))
    )
    .onConflictDoUpdate({
      target: [schema.puzzleTime.userId, schema.puzzleTime.puzzleId, schema.puzzleTime.hour],
      set: {seconds: sql`${schema.puzzleTime.seconds} + excluded.seconds`},
    });
}

/** The links a new workspace was created with: well-formed web links only, a few at most. */
const givenLinks = (links: unknown) =>
  z
    .array(z.object({name: z.string().min(1).max(100), url: z.url({protocol: /^https?$/})}))
    .max(5)
    .catch([])
    .parse(links);

/** How long an emailed invitation works. */
export const INVITATION_DAYS = 7;

/**
 * The longest team or event name. Both go into invitation emails sent from our address, so they
 * can't be used to carry a letter's worth of someone else's text.
 */
export const WORKSPACE_NAME_MAX = 100;

/** Email changes one person may ask for in a day (each sends an email to the new address). */
const CHANGE_EMAILS_PER_DAY = 10;

/** `text`, cut to `max` characters (ending in "…" when cut). */
const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

export const auth = betterAuth({
  database: drizzleAdapter(db, {provider: "sqlite", schema}),
  advanced: {
    database: {joins: true},
    // Set by Cloudflare to the connecting client. The default (X-Forwarded-For) can be sent by the
    // client too, and then rate limiting can't tell anyone apart.
    ipAddress: {ipAddressHeaders: ["cf-connecting-ip"]},
  },
  // Counted by Cloudflare's rate-limiting bindings (see auth-rate-limit.ts).
  rateLimit: authRateLimit,
  emailAndPassword: {
    enabled: true,
    // Whoever reset a forgotten password may be locking someone else out: anyone signed in with
    // the old one is signed out, this browser included.
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({user, url}) => {
      sendActionEmail({
        to: user.email,
        subject: m.core_lib_auth_reset_subject(),
        intro: [m.core_lib_auth_reset_intro({email: user.email})],
        action: {label: m.core_lib_auth_reset_action(), url},
        outro: [m.core_lib_auth_reset_outro()],
      });
    },
  },
  socialProviders: {
    google: {
      prompt: "select_account",
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    },
  },
  emailVerification: {
    // Also used when you change your email: it goes to the new address.
    sendVerificationEmail: async ({user, url}) => {
      sendActionEmail({
        to: user.email,
        subject: m.core_lib_auth_verify_subject(),
        intro: [m.core_lib_auth_verify_intro({email: user.email})],
        action: {label: m.core_lib_auth_verify_action(), url},
        outro: [m.core_lib_auth_verify_outro()],
      });
    },
  },
  // Email changes send a confirmation to any address given: capped per person, not only per IP.
  hooks: {
    before: createAuthMiddleware(async ctx => {
      if (ctx.path !== "/change-email") return;
      const session = await getSessionFromCtx(ctx);
      const body: unknown = ctx.body;
      const newEmail =
        body && typeof body === "object" && "newEmail" in body && typeof body.newEmail === "string"
          ? body.newEmail.trim().toLowerCase()
          : "";
      // Without either, the endpoint refuses on its own.
      if (!session || !newEmail) return;
      // Counted like a workspace's invitation emails, in a room of the person's own.
      const room = env.WORKSPACE_ROOMS.getByName(`change-email:${session.user.id}`);
      const refused = await room.takeInvitationEmails([newEmail], CHANGE_EMAILS_PER_DAY);
      if (refused[newEmail]) {
        throw new APIError("TOO_MANY_REQUESTS", {
          code: "CHANGE_EMAIL_LIMIT",
          message: m.pub_profile_email_too_many(),
        });
      }
    }),
  },
  databaseHooks: {
    user: {
      create: {
        // The forms check names too, but the API can be called without them.
        before: async (user, ctx) => {
          let name = normalizeUserName(user.name);
          // A Google account with no usable name gets its email's first part instead of being
          // turned away.
          if (userNameProblem(name) && ctx?.path !== "/sign-up/email") {
            name = normalizeUserName(user.email.split("@")[0] ?? "");
          }
          const problem = userNameProblem(name);
          if (problem) throw new APIError("BAD_REQUEST", {message: problem});
          return {data: {...user, name}};
        },
        after: async user => {
          trackServerEvent("user_signed_up", {distinctId: user.id});
        },
      },
      update: {
        before: async user => {
          // Most updates (email verified, image) leave the name alone.
          if (typeof user.name !== "string") return {data: user};
          const name = normalizeUserName(user.name);
          const problem = userNameProblem(name);
          if (problem) throw new APIError("BAD_REQUEST", {message: problem});
          return {data: {...user, name}};
        },
      },
    },
  },
  user: {
    additionalFields: {notificationsDisabled: {type: "boolean", defaultValue: false}},
    changeEmail: {enabled: true},
    deleteUser: {
      enabled: true,
      // Activity entries, guesses, "I helped" and time on puzzles cascade with their user, which
      // would erase this person from every team's history. Hand them to a shared "Deleted user"
      // first, so the history survives.
      beforeDelete: async user => {
        // Member rows go with the account: a workspace they alone own, with others still in it,
        // would be left with nobody who can manage it.
        const stranded = await workspacesOnlyOwnedBy(user.id);
        if (stranded.length > 0) {
          const workspaces = new Intl.ListFormat(getLocale(), {type: "conjunction"}).format(
            stranded.map(workspace => workspace.teamName || workspace.name)
          );
          throw new APIError("BAD_REQUEST", {
            message: m.core_lib_auth_delete_only_owner({workspaces}),
          });
        }
        await db
          .insert(schema.user)
          .values({
            id: DELETED_USER_ID,
            name: "Deleted user",
            email: "deleted-user@wafflehaus.invalid",
          })
          .onConflictDoNothing();
        await reassignHistory(user.id, DELETED_USER_ID);
        // Noted now (their memberships go with the account), acted on in afterDelete.
        const workspaces = await db
          .select({
            id: schema.organization.id,
            slug: schema.organization.slug,
            googleFolderId: schema.organization.googleFolderId,
          })
          .from(schema.member)
          .innerJoin(schema.organization, eq(schema.member.organizationId, schema.organization.id))
          .where(eq(schema.member.userId, user.id));
        workspacesOfDeletedUsers.set(user.id, workspaces);
      },
      // Once the account is gone: their open pages in each workspace are cut off, and their access
      // to each team's Drive folder is taken away (the workflow acts on whether they're still a
      // member).
      afterDelete: async user => {
        const workspaces = workspacesOfDeletedUsers.get(user.id) ?? [];
        workspacesOfDeletedUsers.delete(user.id);
        await Promise.all(workspaces.map(workspace => disconnectFromWorkspace(workspace, user.id)));
        // Their uploaded profile pictures go with them.
        const avatars = await env.R2.list({prefix: avatarKeyPrefix(user.id)});
        if (avatars.objects.length > 0) await env.R2.delete(avatars.objects.map(o => o.key));
        await startDriveAccess(
          workspaces
            .filter(workspace => workspace.googleFolderId !== null)
            .map(workspace => ({
              workspaceId: workspace.id,
              userId: user.id,
              name: user.name,
              email: user.email,
            }))
        );
      },
    },
  },
  // In dev, trust any localhost port so `vp dev --port <n>` works (e.g. for Google sign-in). Never in
  // production: a page served from someone's localhost could otherwise act with their session.
  trustedOrigins: [
    "https://www.wafflehaus.io",
    ...(import.meta.env?.DEV ? ["http://localhost:*"] : []),
    // The Chrome extension, which exchanges and refreshes its OAuth tokens from its own pages.
    `chrome-extension://${EXTENSION_ID}`,
  ],
  // The JWT plugin's own session-token endpoint: unused (the OAuth provider issues the tokens).
  disabledPaths: ["/token"],
  plugins: [
    // Passkeys are bound to the registrable domain, so one works on www.wafflehaus.io and the apex.
    passkey({rpID: import.meta.env?.DEV ? "localhost" : "wafflehaus.io", rpName: "WOW"}),
    // Remembers (in a cookie) how this browser last signed in, so the login page can say so.
    lastLoginMethod(),
    // Support for whoever runs WOW: "log in as" someone (impersonation) to see what they see. Who
    // may is the ADMIN_USER_IDS secret (user ids, comma-separated); accounts start with the
    // "user" role and only an admin can change one. Without the secret, nobody can.
    admin({
      adminUserIds: (process.env.ADMIN_USER_IDS ?? "")
        .split(",")
        .map(id => id.trim())
        .filter(Boolean),
      // An hour, then back to signed out (stopping sooner returns to your own account).
      impersonationSessionDuration: 60 * 60,
      allowImpersonatingAdmins: false,
    }),
    // Captcha is optional: only enforce it when both the secret and the site key the auth pages
    // render with (same `import.meta.env` value as `src/components/captcha.tsx`) are configured.
    ...(process.env.TURNSTILE_SECRET_KEY && import.meta.env?.VITE_PUBLIC_TURNSTILE_SITE_KEY
      ? [
          captcha({
            provider: "cloudflare-turnstile",
            secretKey: process.env.TURNSTILE_SECRET_KEY,
            endpoints: [
              "/sign-in/email",
              "/sign-up/email",
              "/forget-password",
              "/request-password-reset",
            ],
          }),
        ]
      : []),
    organization({
      membershipLimit: 500,
      // Inviting by email (Settings › Members). The link only works for the invited address.
      invitationExpiresIn: INVITATION_DAYS * 24 * 60 * 60,
      invitationLimit: 50,
      sendInvitationEmail: async ({id, email, organization: org, inviter}) => {
        // Our extra columns are on the row, just not in the plugin's type.
        const fields: Record<string, unknown> = org;
        const teamName = typeof fields.teamName === "string" ? fields.teamName : "";
        const eventName = typeof fields.eventName === "string" ? fields.eventName : "";
        // Cut short too, for names from before the limits (and the inviter's own name, which has
        // none of ours).
        const team = clip(teamName || org.name, WORKSPACE_NAME_MAX);
        const event = clip(eventName, WORKSPACE_NAME_MAX);
        const inviterName = clip(inviter.user.name, WORKSPACE_NAME_MAX);
        sendActionEmail({
          to: email,
          subject: m.core_lib_auth_invite_subject({inviter: inviterName, team}),
          intro: [
            event
              ? m.core_lib_auth_invite_intro_event({inviter: inviterName, team, event})
              : m.core_lib_auth_invite_intro({inviter: inviterName, team}),
          ],
          action: {
            label: m.core_lib_auth_invite_action(),
            url: `${process.env.BETTER_AUTH_URL ?? "https://www.wafflehaus.io"}/workspaces/invite/${id}`,
          },
          outro: [
            m.core_lib_auth_invite_outro_accept({email, days: INVITATION_DAYS}),
            m.core_lib_auth_invite_outro_ignore(),
          ],
        });
      },
      organizationHooks: {
        // Only owners invite. (Old "admin" members count as members in WOW, but the plugin's own
        // rules would let them.)
        beforeCreateInvitation: async ({invitation, inviter}) => {
          const member = await db
            .select({role: schema.member.role})
            .from(schema.member)
            .where(
              and(
                eq(schema.member.organizationId, invitation.organizationId),
                eq(schema.member.userId, inviter.id)
              )
            )
            .get();
          if (member?.role !== "owner") {
            throw new APIError("FORBIDDEN", {message: m.core_lib_auth_only_owners_invite()});
          }
          if (invitation.role !== "member") {
            throw new APIError("BAD_REQUEST", {message: m.core_lib_auth_invite_as_members()});
          }
        },
        // Removed through the auth API rather than WOW's own (workspaces.members.remove): cut off
        // the same way.
        afterRemoveMember: async ({user, organization: org}) => {
          await disconnectFromWorkspace(org, user.id);
        },
        beforeCreateOrganization: async ({organization: org}) => {
          // Its address is /<slug>: not one of the app's own, and a working URL.
          const slugProblem = workspaceSlugProblem(org.slug ?? "");
          if (slugProblem) throw new APIError("BAD_REQUEST", {message: slugProblem});
          // Email addresses ignore case, so the contact email <slug>@wafflehaus.io needs a slug no
          // other workspace has in any case ("NightOwls" and "nightowls" would share one).
          const sameAddress = await db
            .select({id: schema.organization.id})
            .from(schema.organization)
            .where(sql`lower(${schema.organization.slug}) = ${org.slug?.toLowerCase() ?? ""}`)
            .get();
          if (sameAddress) {
            throw new APIError("BAD_REQUEST", {message: m.core_lib_auth_slug_taken()});
          }
          // The same limits as changing them later (workspaces.update).
          const fields: Record<string, unknown> = org;
          for (const name of [org.name, fields.teamName, fields.eventName]) {
            if (typeof name === "string" && name.length > WORKSPACE_NAME_MAX) {
              throw new APIError("BAD_REQUEST", {
                message: m.core_lib_auth_name_too_long({max: WORKSPACE_NAME_MAX}),
              });
            }
          }
          if (typeof org.password !== "string" || org.password.length < 8) {
            throw new APIError("BAD_REQUEST", {message: m.core_lib_auth_password_too_short()});
          }
        },
        afterCreateOrganization: async ({organization: org, user}) => {
          trackServerEvent("workspace_created", {distinctId: user.id, workspaceId: org.id});
          await db
            .update(schema.organization)
            .set({
              tags: ["crossword", "physical"],
              // Links given at creation (the hunt's website, when picked from the hunt list) come
              // first, then the usual solving tools.
              links: [
                ...givenLinks(org.links),
                {name: "Nutrimatic", url: "https://nutrimatic.org"},
                {name: "Qat", url: "https://www.quinapalus.com/cgi-bin/qat"},
                {name: "util.in", url: "https://util.in"},
              ],
            })
            .where(eq(schema.organization.id, org.id));
          // The creator gets the full guided tour the first time they open the workspace.
          await db
            .update(schema.member)
            .set({tour: newTourState("captain")})
            .where(
              and(eq(schema.member.organizationId, org.id), eq(schema.member.userId, user.id))
            );
        },
      },
      schema: {
        organization: {
          additionalFields: {
            teamName: {type: "string"},
            eventName: {type: "string"},
            password: {type: "string"},
            comment: {type: "string", required: false},
            commentUpdatedAt: {type: "date", required: false},
            commentUpdatedBy: {type: "string", required: false},
            // OAuth credentials: server-only. Never returned by the auth API (e.g.
            // `organization.list()`) and not settable through it.
            googleAccessToken: {type: "string", required: false, returned: false, input: false},
            googleRefreshToken: {type: "string", required: false, returned: false, input: false},
            googleTokenExpiresAt: {type: "date", required: false, returned: false, input: false},
            // Point at external resources (a Drive folder, a Discord server): set only by the app
            // after the owner connects them, never by a client through the auth API. A workspace
            // created with someone else's discordGuildId could rewrite that server's channels.
            googleFolderId: {type: "string", required: false, input: false},
            googleTemplateFileId: {type: "string", required: false, input: false},
            discordGuildId: {type: "string", required: false, input: false},
            // Which tools the team chose (see workspace-tools.tsx): "builtin" or "google" sheets,
            // "builtin" or "discord" calls. A choice, kept apart from the connections, so switching
            // back to built-in leaves existing Google Sheets and Discord channels working.
            sheetsTool: {type: "string", required: true, defaultValue: "builtin", input: false},
            voiceTool: {type: "string", required: true, defaultValue: "builtin", input: false},
            // When an owner archived it: hidden from everyone's workspace list (see setArchived).
            archivedAt: {type: "date", required: false, input: false},
            tags: {type: "string[]", required: false},
            links: {type: "json", required: false},
            // Optional hunt clock (the header shows elapsed/remaining time when set).
            huntStartsAt: {type: "date", required: false},
            huntEndsAt: {type: "date", required: false},
            huntLocation: {type: "string", required: false},
            // Look and feel: accent color, emoji, team custom emoji (see workspace-theme.ts).
            theme: {type: "json", required: false},
          },
        },
        member: {
          additionalFields: {
            favoritePuzzleIds: {type: "string[]", required: false},
            tour: {type: "json", required: false, input: false},
          },
        },
      },
    }),
    // Signs the OAuth provider's access tokens (JWTs for API_RESOURCE), verified in-process by
    // src/server/request-session.ts. No JWT header on ordinary session requests.
    jwt({disableSettingJwtHeader: true}),
    // OAuth 2.1 provider, for first-party clients: the Chrome extension (src/lib/extension.ts).
    // A migration registers it, and the API (API_RESOURCE) as the resource its tokens are for,
    // rather than the `resources` option, which seeds at startup: I/O a Worker can't do there.
    // /oauth/login sends someone not signed in to the login page and back; the extension skips
    // the consent page, which is here for any other client.
    oauthProvider({
      loginPage: "/oauth/login",
      consentPage: "/oauth/consent",
      // Clients and resources only come from migrations: nobody registers, edits or lists them
      // through the API (by default any signed-in user could create clients).
      clientPrivileges: () => false,
      resourcePrivileges: () => false,
      cachedTrustedClients: new Set([EXTENSION_CLIENT_ID]),
      // Refresh tokens rotate on every use, and using an old one again revokes them all (theft
      // protection). A refresh whose answer never arrived (the extension's service worker stopped,
      // or the network dropped) would then sign the extension out; within a minute, asking again
      // with the old token gets the same answer instead.
      refreshTokenReuseInterval: 60,
    }),
    tanstackStartCookies(),
  ],
  session: {cookieCache: {enabled: true, maxAge: 5 * 60}},
});
