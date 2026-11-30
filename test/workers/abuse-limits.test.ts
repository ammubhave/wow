import {env} from "cloudflare:workers";
import {beforeAll, describe, expect, it} from "vite-plus/test";

import type {ChatMessage} from "@/server/do/chat";
import {
  INVITATION_EMAILS_PER_ADDRESS_PER_DAY,
  INVITATION_EMAILS_PER_DAY,
} from "@/server/do/workspace";

import {migrate} from "./db";
import {openSocket} from "./socket";

beforeAll(migrate);

describe("archiving with rooms open", () => {
  it("stops an open chat connection posting once the workspace is archived, and lets it again after", async () => {
    const puzzleId = crypto.randomUUID();
    const stub = env.CHAT_ROOMS.getByName(puzzleId);
    const socket = await openSocket(stub, `https://wow.test/api/chat/${puzzleId}`);
    await socket.next(m => m.type === "snapshot");

    await stub.setReadOnly(true);
    socket.send({type: "send", text: "after archiving"});
    await expect(socket.next(m => m.type === "message", 500)).rejects.toThrow();

    await stub.setReadOnly(false);
    socket.send({type: "send", text: "after unarchiving"});
    const sent = await socket.next<{message: ChatMessage}>(m => m.type === "message" && m.isNew);
    expect(sent.message.text).toBe("after unarchiving");
    socket.close();
  });
});

describe("invitation email limits", () => {
  it("caps emails to one address, and doesn't count one that was handed back", async () => {
    const room = env.WORKSPACE_ROOMS.getByName(crypto.randomUUID());
    for (let i = 0; i < INVITATION_EMAILS_PER_ADDRESS_PER_DAY; i++) {
      // oxlint-disable-next-line no-await-in-loop
      expect(await room.takeInvitationEmails(["ada@example.com"])).toEqual({});
    }
    expect(await room.takeInvitationEmails(["ada@example.com", "bob@example.com"])).toEqual({
      "ada@example.com": "address",
    });
    await room.returnInvitationEmail("ada@example.com");
    expect(await room.takeInvitationEmails(["ada@example.com"])).toEqual({});
  });

  it("caps a workspace's emails per day", async () => {
    const room = env.WORKSPACE_ROOMS.getByName(crypto.randomUUID());
    const emails = Array.from(
      {length: INVITATION_EMAILS_PER_DAY + 2},
      (_, i) => `person${i}@example.com`
    );
    const refused = await room.takeInvitationEmails(emails);
    expect(Object.keys(refused)).toEqual(emails.slice(INVITATION_EMAILS_PER_DAY));
    expect(new Set(Object.values(refused))).toEqual(new Set(["workspace"]));
  });

  it("takes a lower daily cap (one person's email changes)", async () => {
    const room = env.WORKSPACE_ROOMS.getByName(`change-email:${crypto.randomUUID()}`);
    const emails = ["a@example.com", "b@example.com", "c@example.com"];
    expect(await room.takeInvitationEmails(emails, 2)).toEqual({"c@example.com": "workspace"});
    expect(await room.takeInvitationEmails(["d@example.com"], 2)).toEqual({
      "d@example.com": "workspace",
    });
  });
});
