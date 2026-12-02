import {z} from "zod";

/**
 * Voice rooms (Cloudflare Realtime SFU, via partytracks). Media flows between browsers and
 * Cloudflare; this app only tracks who is in which room and which SFU tracks they publish. That
 * presence rides on the workspace's websocket (WorkspaceRoom), so the board can show who's talking
 * where without another connection.
 *
 * A room is a puzzle id, or `VOICE_LOBBY` for the workspace-wide lobby.
 */
export const VOICE_LOBBY = "lobby";

const sessionIdSchema = z.string().min(1).max(128);
const trackSchema = z.object({sessionId: sessionIdSchema, trackName: z.string().max(128)});
export type VoiceTrack = z.infer<typeof trackSchema>;

/**
 * Who's talking travels over SFU data channels, never through the workspace room (which would wake
 * per word). Each tab keeps one small SFU session of its own for it (see talk-link.ts): while in a
 * call it publishes a data channel of this name there, sending whether it's talking; every tab that
 * shows a call pulls the channels of the people in it. Only channels of this name may be
 * published or pulled through the voice proxy.
 */
export const TALK_CHANNEL = "talk";

/** What a client reports about itself (sent over the workspace websocket). */
export const voiceUpdateSchema = z.object({
  type: z.literal("voice"),
  // null: not in a call.
  room: z.string().min(1).max(64).nullable(),
  muted: z.boolean(),
  /** Hearing nobody (and muted). Optional: older clients don't send it. */
  deafened: z.boolean().optional(),
  camera: z.boolean(),
  screen: z.boolean(),
  tracks: z.object({
    mic: trackSchema.optional(),
    camera: trackSchema.optional(),
    screenVideo: trackSchema.optional(),
    screenAudio: trackSchema.optional(),
  }),
  /** The SFU session publishing this tab's TALK_CHANNEL, once it does (none from older clients). */
  talk: sessionIdSchema.optional(),
});
export type VoiceUpdate = z.infer<typeof voiceUpdateSchema>;

/** The SFU sessions a call state claims as its own: its tracks', and its talk channel's. */
export const voiceSessionIds = (update: Pick<VoiceUpdate, "tracks" | "talk">) => [
  ...new Set([
    ...Object.values(update.tracks).map(track => track.sessionId),
    ...(update.talk ? [update.talk] : []),
  ]),
];

/**
 * What clients send: only their own call state. Who's talking goes over data channels instead
 * (see TALK_CHANNEL). Older clients still send `{type: "speaking"}`, which fails this and is
 * ignored.
 */
export const voiceClientMessageSchema = voiceUpdateSchema;

export type VoiceUser = {id: string; name: string; email: string | null; image: string | null};

export type VoiceParticipant = Omit<VoiceUpdate, "type" | "room"> & {
  /** One per browser tab: the same person can be in a call from one tab only, but it's per tab. */
  connectionId: string;
  user: VoiceUser;
  /** Muted by a moderator (see VoiceModeration): only a moderator can unmute them. */
  serverMuted?: true;
  /** Deafened (and muted) by a moderator. */
  serverDeafened?: true;
};

/**
 * Moderation in calls, by the workspace's owners (as in Discord): mute or deafen someone until an
 * owner lifts it, move them to another call, or take them out of theirs. The owners' procedures
 * check who may (workspaces.voice); the workspace room carries it out.
 */
export type VoiceModeration = {
  muted: boolean;
  /** Deafened implies muted. */
  deafened: boolean;
  /** Who did it, to show them. */
  by: string;
};

/** Sent to every client whenever anyone joins, leaves or changes their call state. */
export type VoiceState = {type: "voice"; rooms: Record<string, VoiceParticipant[]>};

/** Sent once per socket: which `connectionId` is this tab. */
export type VoiceHello = {type: "voiceHello"; connectionId: string};

/**
 * Sent to your other tabs/devices when you unmute in one, so you're only ever unmuted in one
 * place.
 */
export type VoiceMute = {type: "voiceMute"};

/**
 * Sent to the socket whose call state the room refused: it claimed tracks of an SFU session the
 * room doesn't know as yours (most likely one whose record was pruned). The browser starts over.
 */
export type VoiceError = {type: "voiceError"; error: "unknownSession"};

/**
 * Sent to someone's sockets when a moderator mutes or deafens them, or lifts it, and on connecting
 * while it lasts. Older clients ignore it; they're muted with `voiceMute` too, and the room keeps
 * them muted whatever they say.
 */
export type VoiceModerated = {type: "voiceModerated"} & VoiceModeration;

/** Sent to someone's sockets in a call: a moderator moved them to `room`. */
export type VoiceMoved = {type: "voiceMoved"; room: string; by: string};

/** Sent to someone's sockets in a call: a moderator took them out of it. */
export type VoiceDisconnected = {type: "voiceDisconnected"; by: string};

export type VoiceServerMessage =
  | VoiceState
  | VoiceHello
  | VoiceMute
  | VoiceError
  | VoiceModerated
  | VoiceMoved
  | VoiceDisconnected;

/** Who is in a call room, and how many of them share their camera or screen. */
export type VoiceRoomCounts = {people: number; cameras: number; screens: number};

/**
 * Voice usage accounting: each call room's counts since `at`. Kept by the workspace room and closed
 * out whenever anyone joins, leaves or changes their call state.
 */
export type VoiceUsageSample = {at: number; rooms: Record<string, VoiceRoomCounts>};

export type VoiceStreamKind = "audio" | "camera" | "screen";

/**
 * Seconds of media streams the voice service delivered over a period, by kind. Everyone in a room
 * receives every stream the others publish: n people for t seconds is n × (n − 1) × t of audio,
 * and each camera or screen is (n − 1) × t more. This is what the SFU bills (egress).
 */
export type VoiceUsagePeriod = {room: string; kind: VoiceStreamKind; streamSeconds: number};

/** The usage of each call room from `sample.at` until `now` (at the counts of the sample). */
export function voiceUsageSince(
  sample: VoiceUsageSample | undefined,
  now: number
): VoiceUsagePeriod[] {
  if (!sample) return [];
  const seconds = Math.max(0, (now - sample.at) / 1000);
  // Under a second (e.g. two state changes in a row): not worth recording.
  if (seconds < 1) return [];
  return Object.entries(sample.rooms).flatMap(([room, {people, cameras, screens}]) => {
    const receivers = Math.max(0, people - 1);
    const streams: [VoiceStreamKind, number][] = [
      ["audio", people],
      ["camera", cameras],
      ["screen", screens],
    ];
    return streams
      .filter(([, publishers]) => publishers * receivers > 0)
      .map(([kind, publishers]) => ({room, kind, streamSeconds: seconds * publishers * receivers}));
  });
}
