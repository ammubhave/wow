import {env} from "cloudflare:workers";
import {beforeAll, describe, expect, it} from "vite-plus/test";

import {HEARTBEAT_PING, HEARTBEAT_PONG} from "@/lib/socket-heartbeat";

import {migrate} from "./db";
import {openSocket} from "./socket";

beforeAll(migrate);

describe("sheet room", () => {
  it("answers pings, so the sheet's socket can be kept alive", async () => {
    const puzzleId = crypto.randomUUID();
    const stub = env.SHEET_ROOMS.getByName(puzzleId);
    const socket = await openSocket(stub, `https://wow.test/api/sheet/${puzzleId}`);
    socket.sendRaw(HEARTBEAT_PING);
    expect(await socket.next(m => m === HEARTBEAT_PONG)).toBe(HEARTBEAT_PONG);
    socket.close();
  });
});
