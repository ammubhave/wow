import {useEffect, useRef, useState} from "react";
import {z} from "zod";

import {
  joinPresence,
  leavePresence,
  setPresenceStatus,
  setPresences,
} from "@/features/presences/presences";
import {apiSocketUrl} from "@/lib/api-endpoint";
import {sharedStatus, useMyStatus} from "@/lib/my-status";
import {presenceStatusSchema, statusKey} from "@/lib/presence-status";
import {useWebSocket} from "@/lib/use-websocket";

const userSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  image: z.string().nullable(),
  status: presenceStatusSchema.optional(),
});

/** The room sends everything once on connect, then only who joined or left where. */
const presenceMessageSchema = z.discriminatedUnion("type", [
  z.object({type: z.literal("snapshot"), presences: z.record(z.string(), userSchema.array())}),
  z.object({type: z.literal("join"), location: z.string(), user: userSchema}),
  z.object({type: z.literal("leave"), location: z.string(), userId: z.string()}),
  z.object({
    type: z.literal("status"),
    userId: z.string(),
    status: presenceStatusSchema.nullable(),
  }),
]);

export function PresencesWebSocket({
  workspaceSlug,
  puzzleId,
  children,
}: {
  workspaceSlug: string;
  puzzleId?: string;
  children: React.ReactNode;
}) {
  const [myStatus, setMyStatus] = useMyStatus();
  const shared = sharedStatus(myStatus);
  const sharedKey = statusKey(shared);
  const params = new URLSearchParams({workspaceSlug});
  if (puzzleId) params.set("puzzleId", puzzleId);
  // Your status when the page opened, so the first connection shows it from the start. Read once,
  // so changing it doesn't reconnect: changes, and the status after a reconnect, are sent below.
  const [initialStatus] = useState(shared);
  if (initialStatus) params.set("status", JSON.stringify(initialStatus));
  const statusRef = useRef(shared);
  const sendRef = useRef<((message: unknown) => void) | null>(null);
  const {sendJsonMessage} = useWebSocket(apiSocketUrl(`/api/presence?${params}`), {
    share: false,
    shouldReconnect: () => true,
    // Notices a dead connection and reconnects (the room answers pings, and drops sockets that
    // stop pinging, so a closed laptop doesn't go on showing as here).
    keepAlive: true,
    // A reconnect starts from the URL's (first) status: say the current one. A puzzle's socket too,
    // or the room would go on showing (and telling newcomers) that old status for it.
    onOpen: () => {
      if (statusKey(statusRef.current) !== statusKey(initialStatus)) {
        sendRef.current?.({type: "status", status: statusRef.current});
      }
    },
    // Dispatch straight from the message handler instead of mirroring `lastJsonMessage` through an
    // effect: no extra render per message, and a malformed message is dropped rather than throwing
    // during commit (which would take down the whole workspace tree).
    onMessage: event => {
      let data: unknown;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      const payload = presenceMessageSchema.safeParse(data);
      if (!payload.success) return;
      const message = payload.data;
      if (message.type === "snapshot") setPresences(message.presences);
      else if (message.type === "join") joinPresence(message);
      else if (message.type === "status") setPresenceStatus(message);
      else leavePresence(message);
    },
    // Nothing reads `lastMessage`; skip storing it so messages don't re-render this component.
    filter: () => false,
  });

  // Your status changed (in this tab or another): tell the room, which tells everyone. The
  // workspace-wide socket says it; a puzzle's socket would only repeat it.
  useEffect(() => {
    sendRef.current = sendJsonMessage;
  }, [sendJsonMessage]);
  useEffect(() => {
    if (statusKey(statusRef.current) === sharedKey) return;
    statusRef.current = shared;
    if (!puzzleId) sendJsonMessage({type: "status", status: shared});
    // `sharedKey` stands for `shared` (a new object each render).
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedKey, puzzleId, sendJsonMessage]);

  // A status set to clear itself ("clear after"): cleared then, which tells the team.
  const until = myStatus?.until ?? null;
  useEffect(() => {
    if (puzzleId || until === null) return undefined;
    const timer = window.setTimeout(() => setMyStatus(null), Math.max(0, until - Date.now()));
    return () => window.clearTimeout(timer);
  }, [until, puzzleId, setMyStatus]);

  return children;
}
