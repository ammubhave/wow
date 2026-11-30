import {REMOVED_CLOSE_CODE} from "@/lib/socket-close";

/**
 * The room's sockets that can still be sent to. One the room closed itself stays in
 * `getWebSockets()` until the browser answers, and sending to it throws, which would cut a
 * broadcast short for everyone after it.
 */
export function openSockets(ctx: DurableObjectState) {
  return ctx.getWebSockets().filter(ws => ws.readyState === WebSocket.OPEN);
}

/** Closes someone's sockets because they're no longer in the workspace (see REMOVED_CLOSE_CODE). */
export function closeRemoved(sockets: WebSocket[]) {
  for (const ws of sockets) {
    try {
      ws.close(REMOVED_CLOSE_CODE, "No longer in this workspace");
    } catch {
      // Already closed.
    }
  }
}
