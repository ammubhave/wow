import {describe as group, expect, it} from "vite-plus/test";

import type {WorkspaceNotification} from "@/server/notifications";

import {describe} from "./notification-text";

const mention = (puzzleId: string | null, puzzleName: string | null): WorkspaceNotification => ({
  type: "mention",
  id: "n1",
  timestamp: 0,
  toUserIds: ["ada"],
  from: {id: "bob", name: "Bob"},
  puzzleId,
  puzzleName,
  text: "@Ada look",
});

/** The title without the direction marks `isolate` adds around names. */
const title = (notification: WorkspaceNotification) =>
  describe(notification).title.replaceAll(/[⁦-⁩]/g, "");

group("a mention's title", () => {
  it("names the puzzle", () => {
    expect(title(mention("p1", "Lighthouse"))).toBe("Bob mentioned you in Lighthouse");
  });

  it("names the team chat in the reader's language, however it was stored", () => {
    expect(title(mention(null, null))).toBe("Bob mentioned you in Team chat");
    // Older ones stored the server's words.
    expect(title(mention(null, "团队聊天"))).toBe("Bob mentioned you in Team chat");
  });
});
