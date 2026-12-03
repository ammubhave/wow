import {beforeAll, describe, expect, it} from "vite-plus/test";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {NOTIFY_WINDOW_MS, SENDER_NOTIFY_LIMIT, UNVERIFIED_NOTIFY_LIMIT} from "@/server/email-auth";
import {withinNotifyLimit} from "@/server/inbound-email";

import {migrate} from "./db";

beforeAll(migrate);

const id = () => crypto.randomUUID();

async function workspace() {
  const workspaceId = id();
  await db
    .insert(schema.organization)
    .values({id: workspaceId, name: "Waffles", slug: workspaceId, createdAt: new Date()});
  return workspaceId;
}

/** Saves `count` emails, a second apart, ending at `at`; returns their ids. */
async function emails(
  workspaceId: string,
  count: number,
  {from, verified, at}: {from: string; verified: boolean; at: number}
) {
  const ids: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const emailId = id();
    ids.push(emailId);
    // oxlint-disable-next-line no-await-in-loop -- in order, a second apart.
    await db
      .insert(schema.workspaceEmail)
      .values({
        id: emailId,
        workspaceId,
        receivedAt: new Date(at - i * 1000),
        fromAddress: from,
        senderVerified: verified,
        rawKey: `emails/${workspaceId}/${emailId}.eml`,
      });
  }
  return ids;
}

describe("the notification limit for inbound email", () => {
  it("stops notifying for a sender past the limit, but not for others", async () => {
    const workspaceId = await workspace();
    const now = Date.now();
    const limit = SENDER_NOTIFY_LIMIT.unverified;
    const ids = await emails(workspaceId, limit + 1, {
      from: "x@spam.test",
      verified: false,
      at: now,
    });
    const last = {emailId: ids.at(-1)!, workspaceId, receivedAt: now};
    // The one at the limit: as many before it as allowed.
    const atLimit = {emailId: ids[limit - 1]!, workspaceId, receivedAt: now - 1000};
    await expect(withinNotifyLimit(atLimit, "x@spam.test", false)).resolves.toBe(true);
    // The next one, in any case of the address, is over.
    await expect(withinNotifyLimit(last, "X@Spam.test", false)).resolves.toBe(false);
    // A verified sender in the same workspace still gets through.
    const other = {emailId: id(), workspaceId, receivedAt: now + 1};
    await expect(withinNotifyLimit(other, "hq@hunt.test", true)).resolves.toBe(true);
  });

  it("counts only the last hour", async () => {
    const workspaceId = await workspace();
    const now = Date.now();
    await emails(workspaceId, SENDER_NOTIFY_LIMIT.unverified, {
      from: "x@spam.test",
      verified: false,
      at: now - NOTIFY_WINDOW_MS - 1000,
    });
    await expect(
      withinNotifyLimit({emailId: id(), workspaceId, receivedAt: now}, "x@spam.test", false)
    ).resolves.toBe(true);
  });

  it("limits unverified senders together, however many addresses they use", async () => {
    const workspaceId = await workspace();
    const now = Date.now();
    for (let i = 0; i < UNVERIFIED_NOTIFY_LIMIT; i++) {
      // oxlint-disable-next-line no-await-in-loop -- as above.
      await emails(workspaceId, 1, {from: `x${i}@spam.test`, verified: false, at: now - 1000 - i});
    }
    const next = {emailId: id(), workspaceId, receivedAt: now};
    await expect(withinNotifyLimit(next, "new@spam.test", false)).resolves.toBe(false);
    // Mail from a verified hunt address isn't held up by them.
    await expect(withinNotifyLimit(next, "hq@hunt.test", true)).resolves.toBe(true);
  });

  it("doesn't count other workspaces' emails", async () => {
    const busy = await workspace();
    const quiet = await workspace();
    const now = Date.now();
    await emails(busy, SENDER_NOTIFY_LIMIT.unverified, {
      from: "x@spam.test",
      verified: false,
      at: now,
    });
    await expect(
      withinNotifyLimit({emailId: id(), workspaceId: quiet, receivedAt: now}, "x@spam.test", false)
    ).resolves.toBe(true);
  });
});
