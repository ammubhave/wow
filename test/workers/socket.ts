/** A WebSocket to a Durable Object, opened through its `fetch` (as the app's routes do). */
export async function openSocket(
  stub: {fetch: (input: string, init?: RequestInit) => Promise<Response>},
  url: string,
  headers: Record<string, string> = {}
) {
  const response = await stub.fetch(url, {headers: {Upgrade: "websocket", ...headers}});
  const ws = response.webSocket;
  if (!ws) throw new Error(`No WebSocket (status ${response.status})`);
  ws.accept();
  /** How the room closed it (code and reason), once it does. */
  const closed = new Promise<{code: number; reason: string}>(resolve =>
    ws.addEventListener("close", event => resolve({code: event.code, reason: event.reason}))
  );
  const inbox: unknown[] = [];
  let wake: (() => void) | undefined;
  ws.addEventListener("message", event => {
    const data = String(event.data);
    // Mostly JSON; a heartbeat's pong is a bare string.
    let message: unknown = data;
    try {
      message = JSON.parse(data);
    } catch {
      // Kept as is.
    }
    inbox.push(message);
    wake?.();
  });
  return {
    send: (message: unknown) => ws.send(JSON.stringify(message)),
    /** Sends `message` as is (not as JSON). */
    sendRaw: (message: string) => ws.send(message),
    close: () => ws.close(1000),
    closed,
    /** The next message (received or still to come) that matches. */
    async next<T>(match: (message: any) => boolean, timeoutMs = 5000): Promise<T> {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const i = inbox.findIndex(match);
        // The test says which message it's waiting for, so it names that message's type.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        if (i >= 0) return inbox.splice(i, 1)[0] as T;
        if (Date.now() > deadline) throw new Error("No matching message");
        // oxlint-disable-next-line no-await-in-loop
        await new Promise<void>(resolve => {
          wake = resolve;
          setTimeout(resolve, 50);
        });
      }
    },
  };
}
