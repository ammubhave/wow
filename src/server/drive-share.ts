import {z} from "zod";

import {type DriveShareReason, driveShareReasonText} from "@/lib/drive-share-reason";

/** A Google API error body. */
const googleErrorSchema = z.object({
  error: z
    .object({
      message: z.string().optional(),
      errors: z.array(z.object({reason: z.string().optional()})).optional(),
    })
    .optional(),
});

export type FolderShareResult =
  | {ok: true}
  | {
      ok: false;
      /** Why, in plain words, with what to do about it. */
      detail: string;
      /** Why, as a code, for words in the reader's language later. */
      reason: DriveShareReason;
      /** A file added outside WOW stops the folder being shared with anyone. */
      blocked?: boolean;
      /** Google might well succeed if asked again (rate limited, or an error on its side). */
      retryable?: boolean;
      /**
       * A file in the folder that wasn't made through WOW, which blocks sharing the whole folder
       * (WOW's Drive access only covers files it created), when Google names it.
       */
      blockingFileId?: string;
    };

/** Google's message and the first error's reason (e.g. "userRateLimitExceeded"). */
export async function readError(resp: Response) {
  const text = await resp.text();
  try {
    const parsed = googleErrorSchema.safeParse(JSON.parse(text));
    return {
      message: parsed.data?.error?.message ?? text,
      reason: parsed.data?.error?.errors?.[0]?.reason ?? "",
    };
  } catch {
    return {message: text, reason: ""};
  }
}

/**
 * Gives `email` edit access to the workspace's Drive folder (and so to every puzzle sheet in it).
 *
 * Google only shares with an address that has no Google account by inviting it by email, so then
 * it retries with Google's invitation email.
 */
export async function shareDriveFolder(
  accessToken: string,
  folderId: string,
  email: string
): Promise<FolderShareResult> {
  const share = (notify: boolean) =>
    fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}/permissions?${new URLSearchParams(
        {sendNotificationEmail: String(notify), supportsAllDrives: "true"}
      ).toString()}`,
      {
        method: "POST",
        headers: {Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json"},
        body: JSON.stringify({type: "user", emailAddress: email, role: "writer"}),
      }
    );
  let resp = await share(false);
  if (resp.ok) return {ok: true};
  let error = await readError(resp);
  if (resp.status === 400 && /notif|google account/i.test(error.message)) {
    resp = await share(true);
    if (resp.ok) return {ok: true};
    error = await readError(resp);
  }
  console.warn(`Couldn't share Drive folder ${folderId}: ${resp.status}: ${error.message}`);
  // e.g. "The user has not granted the app … write access to the child file <id>, which would be
  // affected by the operation on the parent."
  const blockingFileId = /child (?:file|item) ([\w-]{10,})/i.exec(error.message)?.[1];
  if (
    blockingFileId ||
    error.reason === "appNotAuthorizedToChild" ||
    error.message.includes("has not granted the app")
  ) {
    const reason: DriveShareReason = {code: blockingFileId ? "blockedByFile" : "blockedByFiles"};
    return {ok: false, blocked: true, blockingFileId, ...withReason(reason)};
  }
  return {
    ok: false,
    ...refused(resp.status, error.message),
    retryable: isRetryableGoogleError(resp.status, error.reason),
  };
}

const withReason = (reason: DriveShareReason) => ({reason, detail: driveShareReasonText(reason)});

const refused = (status: number, message: string) => withReason({code: "refused", status, message});

/** Drive's rate limits, which it can also answer with 403. */
const RATE_LIMIT_REASONS = new Set([
  "userRateLimitExceeded",
  "rateLimitExceeded",
  "sharingRateLimitExceeded",
]);

/** Rate limited, or an error on Google's side: worth asking again later. */
export const isRetryableGoogleError = (status: number, reason: string) =>
  status === 429 || status >= 500 || (status === 403 && RATE_LIMIT_REASONS.has(reason));

/** Said when WOW has no working Google connection to share with. */
export const driveDisconnectedDetail = () => driveShareReasonText({code: "disconnected"});

const permissionsSchema = z.object({
  permissions: z
    .array(z.object({id: z.string(), emailAddress: z.string().optional(), role: z.string()}))
    .optional(),
  nextPageToken: z.string().optional(),
});

/**
 * Takes `email`'s access to the workspace's Drive folder away again (when they're no longer a
 * member). The folder's owner is never touched. Fine if they had no access.
 */
export async function unshareDriveFolder(
  accessToken: string,
  folderId: string,
  email: string
): Promise<
  | {ok: true; removed: boolean}
  | {ok: false; detail: string; reason: DriveShareReason; retryable: boolean}
> {
  const headers = {Authorization: `Bearer ${accessToken}`};
  const base = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}/permissions`;
  let pageToken: string | undefined;
  let removed = false;
  do {
    const params = new URLSearchParams({
      fields: "permissions(id,emailAddress,role),nextPageToken",
      supportsAllDrives: "true",
      ...(pageToken ? {pageToken} : {}),
    });
    // oxlint-disable-next-line no-await-in-loop -- pages come one after another.
    const resp = await fetch(`${base}?${params.toString()}`, {headers});
    if (!resp.ok) {
      // oxlint-disable-next-line no-await-in-loop -- only on the way out.
      const error = await readError(resp);
      return {
        ok: false,
        ...refused(resp.status, error.message),
        retryable: isRetryableGoogleError(resp.status, error.reason),
      };
    }
    // oxlint-disable-next-line no-await-in-loop -- pages come one after another.
    const page = permissionsSchema.parse(await resp.json());
    for (const permission of page.permissions ?? []) {
      if (permission.role === "owner") continue;
      if (permission.emailAddress?.toLowerCase() !== email.toLowerCase()) continue;
      // oxlint-disable-next-line no-await-in-loop -- usually one permission per person.
      const deleted = await fetch(
        `${base}/${encodeURIComponent(permission.id)}?supportsAllDrives=true`,
        {method: "DELETE", headers}
      );
      if (!deleted.ok && deleted.status !== 404) {
        // oxlint-disable-next-line no-await-in-loop -- only on the way out.
        const error = await readError(deleted);
        return {
          ok: false,
          ...refused(deleted.status, error.message),
          retryable: isRetryableGoogleError(deleted.status, error.reason),
        };
      }
      removed = true;
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  return {ok: true, removed};
}
