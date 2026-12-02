import {useQuery, useQueryClient} from "@tanstack/react-query";
import {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState} from "react";
// react-use-websocket is CommonJS-only; its named export interops reliably (the default does not).
import {ReadyState} from "react-use-websocket/dist/lib/constants";
import {toast} from "sonner";

import {voiceMeQueryKey, voiceRoomsQueryKey, voiceSpeakingQueryKey} from "@/hooks/use-workspace";
import {track as trackEvent} from "@/lib/analytics";
import {apiUrl, liveApiAuthHeaders} from "@/lib/api-endpoint";
import {isDoNotDisturb} from "@/lib/do-not-disturb";
import {REMOVED_CLOSE_CODE} from "@/lib/socket-close";
import {canReloadForStaleChunk, isChunkLoadError, reloadForStaleChunk} from "@/lib/stale-chunks";
import {useWebSocket} from "@/lib/use-websocket";
import {workspaceSocketUrl} from "@/lib/workspace-socket";
import {m} from "@/paraglide/messages";
import {
  VOICE_LOBBY,
  type VoiceParticipant,
  type VoiceTrack,
  type VoiceUpdate,
} from "@/server/voice";

import {callSoundsOn, playJoinSound, playLeaveSound} from "./call-sounds";
import type {TrackKind, VoiceEngine} from "./engine";
import {iceServersFor} from "./ice-servers";
import {resumeAudio, watchVoice} from "./media";
import {TalkLink} from "./talk-link";

type Tracks = VoiceUpdate["tracks"];

type VoiceContextValue = {
  /** Who's in which room, for everyone in the workspace. */
  rooms: Record<string, VoiceParticipant[]>;
  /** Connection ids of whoever is talking right now, in any call (see TalkLink). */
  speaking: ReadonlySet<string>;
  /** This tab's connection id (to find yourself among a room's participants). */
  me: string | undefined;
  /** The room this tab is in (listening to), if any. */
  room: string | null;
  engine: VoiceEngine | null;
  muted: boolean;
  camera: boolean;
  screen: boolean;
  /** You're talking while muted (for a nudge). Detected locally; nothing is sent. */
  talkingWhileMuted: boolean;
  /** Listens in `room` (muted): moves you there from any other room. */
  /** Resolves to null if the call couldn't be joined (which it says). */
  join: (room: string) => Promise<VoiceEngine | null>;
  leave: () => void;
  /**
   * Gets a call connection ready ahead of a likely join (the pointer is on a join button), so
   * joining is near instant. Nobody hears it until you join; it's dropped if you don't.
   */
  warm: () => void;
  /** Unmutes, joining `room` first if you're not in it (which mutes you anywhere else). */
  unmute: (room: string) => Promise<void>;
  mute: () => void;
  toggleCamera: () => void;
  toggleScreen: () => void;
};

const VoiceContext = createContext<VoiceContextValue | null>(null);

const NO_ROOMS: Record<string, VoiceParticipant[]> = {};
const NO_SPEAKERS: string[] = [];
const NOBODY: ReadonlySet<string> = new Set();
const NO_TRACKS: Tracks = {};
/** A warmed-up call connection nobody joined with is dropped after this long. */
const WARM_MS = 60_000;

/**
 * Reads voice state the workspace socket keeps in the query cache (see WorkspaceProvider). With
 * `select`, re-renders only when the selected part changes.
 */
export function usePushed<T, S = T>(
  queryKey: readonly unknown[],
  fallback: T,
  select?: (data: T) => S
): S {
  const selected = useQuery<T, Error, S>({
    queryKey,
    queryFn: () => fallback,
    staleTime: Infinity,
    enabled: false,
    select,
  }).data;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- without `select`, S is T.
  return selected ?? (select ? select(fallback) : (fallback as unknown as S));
}

/**
 * Loads the media engine (its code is a separate chunk) and starts publishing. Null if `isGone`
 * by the time the code has loaded (you left the workspace meanwhile): no call is started.
 */
async function createEngine(
  workspaceSlug: string,
  audioElement: HTMLAudioElement,
  onTrack: (kind: TrackKind, track: VoiceTrack | undefined) => void,
  isGone: () => boolean
) {
  // Both at once: the engine's code is usually loaded already (see the prefetch below).
  const [{VoiceEngine}, iceServers] = await Promise.all([
    import("./engine"),
    iceServersFor(apiUrl(`/api/voice/${workspaceSlug}`), liveApiAuthHeaders()),
  ]);
  if (isGone()) return null;
  const engine = new VoiceEngine(workspaceSlug, audioElement, iceServers);
  engine.publish(onTrack);
  return engine;
}

/**
 * Voice calls for the workspace. Lives in the workspace layout, so you stay in a call while moving
 * around; joining another room moves you (always muted). Presence goes over the shared
 * workspace socket, so everyone sees who's in which call without joining; media goes through the
 * SFU, and who's talking over SFU data channels (TalkLink), never through the workspace room.
 */
export function VoiceProvider({
  workspaceSlug,
  children,
}: {
  workspaceSlug: string;
  children: React.ReactNode;
}) {
  const rooms = usePushed(voiceRoomsQueryKey(workspaceSlug), NO_ROOMS);
  const speakingIds = usePushed(voiceSpeakingQueryKey(workspaceSlug), NO_SPEAKERS);
  const me = usePushed<string | undefined>(voiceMeQueryKey(workspaceSlug), undefined);
  const speaking = useMemo(() => new Set(speakingIds), [speakingIds]);
  const {sendJsonMessage, readyState} = useWebSocket(workspaceSocketUrl(workspaceSlug), {
    share: true,
    shouldReconnect: () => true,
    filter: () => false,
    // Removed from the workspace: hang up, and start nothing new (the room has dropped us from
    // the call, and the SFU from what we were pulling). The website leaves the workspace's pages
    // too, which hangs up anyway; the extension's sidebar stays where it is.
    onClose: event => {
      if (event.code === REMOVED_CLOSE_CODE) onRemovedRef.current();
    },
    onMessage: event => {
      const message: {type?: unknown} = JSON.parse(event.data);
      // You unmuted in another tab or on another device: mute here.
      if (message.type === "voiceMute") engineRef.current?.mic.stopBroadcasting();
      // The room didn't know this call's SFU session (see VoiceError): start a new one.
      if (message.type === "voiceError") {
        talkLinkRef.current?.restart();
        onVoiceErrorRef.current();
      }
    },
  });

  // Cut off for no longer being in the workspace (see onClose above).
  const [cutOff, setCutOff] = useState(false);
  const [room, setRoomState] = useState<string | null>(null);
  // Mirrors `room` synchronously, for handlers that run before a re-render (double clicks).
  const roomRef = useRef<string | null>(null);
  const [engine, setEngine] = useState<VoiceEngine | null>(null);
  const [muted, setMuted] = useState(true);
  const [camera, setCamera] = useState(false);
  const [screen, setScreen] = useState(false);
  const [tracks, setTracks] = useState<Tracks>({});
  const [selfSpeaking, setSelfSpeaking] = useState(false);
  // Who's talking (see TalkLink): this tab's talk channel's session while it publishes one, and the
  // sessions of whoever is heard talking.
  const talkLinkRef = useRef<TalkLink | null>(null);
  const [talkSession, setTalkSession] = useState<string | undefined>();
  const [talkingSessions, setTalkingSessions] = useState<ReadonlySet<string>>(NOBODY);
  const audioRef = useRef<HTMLAudioElement>(null);
  const engineRef = useRef<VoiceEngine | null>(null);
  // The engine being created (its code loads lazily), so a double-click doesn't make two.
  const creatingRef = useRef<Promise<VoiceEngine | null> | null>(null);
  // An engine started ahead of a likely join (see `warm`): connected, publishing only silence and
  // empty camera and screen slots, which nobody pulls (so the SFU sends nothing anyone pays for).
  // Joining adopts it, and then only has to say where you are and pull the room.
  const warmRef = useRef<{
    engine: Promise<VoiceEngine | null>;
    discard: ReturnType<typeof setTimeout>;
  } | null>(null);
  // Whether this provider is gone (you left the workspace), for an engine still being created.
  const goneRef = useRef(false);
  const onVoiceErrorRef = useRef<() => void>(() => {});
  const onRemovedRef = useRef<() => void>(() => {});
  // When the call last started over after a VoiceError, so it can't loop.
  const restartedAtRef = useRef(0);

  // Chimes as people come and go in your call, and when you join or leave one (call-sounds.ts).
  // Everyone already in a call you join arrives a moment after you do: that's one chime, not many.
  const othersInCall = room
    ? (rooms[room] ?? [])
        .map(p => p.connectionId)
        .filter(id => id !== me)
        .toSorted()
        .join(" ")
    : "";
  const lastCall = useRef({room: null as string | null, others: new Set<string>(), joinedAt: 0});
  useEffect(() => {
    const previous = lastCall.current;
    const others = new Set(othersInCall.split(" ").filter(Boolean));
    const now = Date.now();
    lastCall.current = {room, others, joinedAt: room !== previous.room ? now : previous.joinedAt};
    if (!callSoundsOn() || isDoNotDisturb()) return;
    if (room !== previous.room) {
      if (room) playJoinSound();
      else playLeaveSound();
      return;
    }
    if (!room || now - previous.joinedAt < 2000) return;
    if ([...others].some(id => !previous.others.has(id))) playJoinSound();
    else if ([...previous.others].some(id => !others.has(id))) playLeaveSound();
  }, [room, othersInCall]);

  // Tell the room our state whenever it changes, and again after the socket reconnects (the
  // server forgets a closed socket's call).
  // Tracks only count in a room: a warmed-up engine's (see `warm`) aren't sent until you join, so
  // warming up doesn't wake the room.
  const sentTracks = room === null ? NO_TRACKS : tracks;
  useEffect(() => {
    if (readyState !== ReadyState.OPEN) return;
    const update: VoiceUpdate = {
      type: "voice",
      room,
      muted,
      camera,
      screen,
      tracks: sentTracks,
      talk: talkSession,
    };
    sendJsonMessage(update);
  }, [readyState, room, muted, camera, screen, sentTracks, talkSession, sendJsonMessage]);

  // Mirror the engine's device state (e.g. screen sharing stopped from the browser's own bar).
  useEffect(() => {
    if (!engine) return undefined;
    const subscriptions = [
      engine.mic.isBroadcasting$.subscribe(on => setMuted(!on)),
      engine.camera.isBroadcasting$.subscribe(setCamera),
      engine.screenshare.isBroadcasting$.subscribe(setScreen),
      engine.mic.error$.subscribe(() => toast.error(m.core_voice_mic_error())),
      engine.camera.error$.subscribe(() => toast.error(m.core_voice_camera_error())),
      engine.screenshare.video.error$.subscribe(error => {
        // Cancelling the browser's screen picker isn't an error worth reporting.
        if (error.name !== "NotAllowedError") toast.error(m.core_voice_screen_error());
      }),
    ];
    return () => subscriptions.forEach(subscription => subscription.unsubscribe());
  }, [engine]);

  // Whether you're talking, from your own mic (once you've unmuted at least once), which also
  // opens and closes the mic's sending (voice activity: see voice-activity.ts).
  useEffect(() => {
    if (!engine) return undefined;
    let stop: (() => void) | undefined;
    const subscription = engine.mic.localMonitorTrack$.subscribe(track => {
      stop?.();
      stop = watchVoice(track, ({transmit, speaking}) => {
        engine.setVoiceActive(transmit);
        setSelfSpeaking(speaking);
      });
    });
    return () => {
      subscription.unsubscribe();
      stop?.();
      setSelfSpeaking(false);
    };
  }, [engine]);

  // Who's talking: you from your own mic (only while unmuted, as that's when others hear you), sent
  // on your talk channel; everyone else from theirs. Pulled for everyone in any call, so the board
  // shows who's talking anywhere.
  const isTalking = selfSpeaking && !muted && room !== null;
  const watchKey = Object.values(rooms)
    .flat()
    .flatMap(p => (p.talk && p.connectionId !== me ? [p.talk] : []))
    .toSorted()
    .join(" ");
  useEffect(() => {
    if (cutOff) {
      talkLinkRef.current?.close();
      talkLinkRef.current = null;
      return;
    }
    const watch = watchKey.split(" ").filter(Boolean);
    const publish = room !== null;
    if (!talkLinkRef.current && !publish && watch.length === 0) return;
    talkLinkRef.current ??= new TalkLink({
      prefix: apiUrl(`/api/voice/${workspaceSlug}`),
      headers: liveApiAuthHeaders,
      onPublished: setTalkSession,
      onTalk: (sessionId, talking) =>
        setTalkingSessions(current => {
          if (current.has(sessionId) === talking) return current;
          const next = new Set(current);
          if (talking) next.add(sessionId);
          else next.delete(sessionId);
          return next;
        }),
    });
    talkLinkRef.current.update({publish, watch});
  }, [watchKey, room, workspaceSlug, cutOff]);
  useEffect(() => talkLinkRef.current?.setTalking(isTalking), [isTalking]);
  useEffect(
    () => () => {
      talkLinkRef.current?.close();
      talkLinkRef.current = null;
    },
    []
  );

  // Kept in the query cache, so the board's badges can select just their own room's part.
  const queryClient = useQueryClient();
  useEffect(() => {
    const ids = Object.values(rooms)
      .flat()
      .filter(p => (p.connectionId === me ? isTalking : p.talk && talkingSessions.has(p.talk)))
      .map(p => p.connectionId);
    queryClient.setQueryData<string[]>(voiceSpeakingQueryKey(workspaceSlug), ids);
  }, [rooms, me, isTalking, talkingSessions, queryClient, workspaceSlug]);

  const leave = useCallback(() => {
    if (roomRef.current !== null) trackEvent("voice_left");
    // The ref, not state: the engine can still be on its way into state.
    engineRef.current?.close();
    engineRef.current = null;
    setEngine(null);
    roomRef.current = null;
    setRoomState(null);
    setTracks({});
    setMuted(true);
  }, []);

  useEffect(() => {
    onRemovedRef.current = () => {
      goneRef.current = true;
      setCutOff(true);
      leave();
      const warmed = warmRef.current;
      warmRef.current = null;
      if (warmed) {
        clearTimeout(warmed.discard);
        void warmed.engine.then(created => created?.close());
      }
    };
  }, [leave]);

  // Starts a call engine (connecting and publishing, but in no room yet). Null if you left the
  // workspace while its code loaded.
  const startEngine = useCallback(
    () =>
      createEngine(
        workspaceSlug,
        audioRef.current!,
        (kind, track) => setTracks(current => ({...current, [kind]: track})),
        () => goneRef.current
      ).then(created => {
        if (created && goneRef.current) {
          created.close();
          return null;
        }
        return created;
      }),
    // oxlint-disable-next-line react/memo-dependencies -- false positive: used in createEngine().
    [workspaceSlug]
  );

  const joinOrThrow = useCallback(
    async (next: string): Promise<VoiceEngine | null> => {
      // The ref, not state: a second click right after the engine was created must reuse it.
      const existing = engineRef.current;
      if (existing && next === roomRef.current) return existing;
      trackEvent("voice_joined", {
        room: next === VOICE_LOBBY ? "lobby" : "puzzle",
        moved: Boolean(existing),
      });
      if (existing) {
        // Moving rooms: you arrive muted, with camera and screen off.
        existing.mic.stopBroadcasting();
        existing.camera.stopBroadcasting();
        existing.screenshare.stopBroadcasting();
        roomRef.current = next;
        setRoomState(next);
        return existing;
      }
      if (!creatingRef.current) {
        const warmed = warmRef.current;
        warmRef.current = null;
        if (warmed) clearTimeout(warmed.discard);
        creatingRef.current = (warmed?.engine ?? startEngine())
          .then(created => {
            if (created) {
              engineRef.current = created;
              setEngine(created);
            }
            return created;
          })
          .finally(() => {
            creatingRef.current = null;
          });
      }
      const created = await creatingRef.current;
      if (!created) return null;
      roomRef.current = next;
      setRoomState(next);
      return created;
    },
    [startEngine]
  );

  const warm = useCallback(() => {
    if (engineRef.current || creatingRef.current || warmRef.current) return;
    const starting = startEngine();
    const drop = () => {
      if (warmRef.current?.engine !== starting) return;
      clearTimeout(warmRef.current.discard);
      warmRef.current = null;
      setTracks({});
      void starting.then(created => created?.close());
    };
    warmRef.current = {engine: starting, discard: setTimeout(drop, WARM_MS)};
    // One that can't connect is dropped quietly: joining starts afresh (and says if that fails).
    void starting.then(created => created?.failed$.subscribe(drop)).catch(drop);
  }, [startEngine]);

  // The call code is a separate download: fetched while idle once anyone's in a call, so the first
  // join doesn't wait for it.
  const anyCalls = Object.keys(rooms).length > 0;
  useEffect(() => {
    if (!anyCalls) return undefined;
    const prefetch = () => void import("./engine").catch(() => {});
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(prefetch, {timeout: 10_000});
      return () => cancelIdleCallback(id);
    }
    const timer = setTimeout(prefetch, 3000);
    return () => clearTimeout(timer);
  }, [anyCalls]);

  // Joining is a click away from everywhere (`void`ed): a failure (the call service unreachable,
  // say) is said here rather than lost.
  const join = useCallback(
    async (next: string) => {
      // Inside the click, before anything is awaited: Safari (and every iOS browser) only lets
      // audio start from a user gesture, so without this you'd hear nothing until you unmuted.
      audioRef.current?.play().catch(() => {});
      resumeAudio();
      try {
        return await joinOrThrow(next);
      } catch (error) {
        // The call code (a separate chunk) is from before a deploy and gone from the server:
        // every join would fail the same way until the page loads the current build, so do that.
        if (isChunkLoadError(error) && canReloadForStaleChunk()) {
          reloadForStaleChunk();
          return null;
        }
        console.error("Couldn't join the call", error);
        toast.error(m.core_voice_join_error(), {id: "voice-join"});
        return null;
      }
    },
    [joinOrThrow]
  );

  // Joining another room first mutes you in the old one, so you're only ever unmuted in one.
  const unmute = useCallback(
    async (target: string) => {
      const joined = await join(target);
      if (!joined) return;
      joined.mic.startBroadcasting();
      trackEvent("voice_unmuted", {room: target === VOICE_LOBBY ? "lobby" : "puzzle"});
    },
    [join]
  );

  // The call can't connect, or lost its connection for good (see VoiceEngine.failed$): say so,
  // and leave rather than sit in a silent call.
  useEffect(() => {
    if (!engine) return undefined;
    const subscription = engine.failed$.subscribe(failure => {
      toast.error(
        failure === "connect" ? m.cn_voice_connect_failed() : m.cn_voice_connection_lost(),
        {id: "voice-join"}
      );
      leave();
    });
    return () => subscription.unsubscribe();
  }, [engine, leave]);

  // The room refused this call's state (a session it no longer knows): start the call over with
  // a new session, in the same room. Once a minute at most; after that, say so and leave.
  useEffect(() => {
    onVoiceErrorRef.current = () => {
      const current = roomRef.current;
      if (!engineRef.current || current === null) return;
      leave();
      if (Date.now() - restartedAtRef.current < 60_000) {
        toast.error(m.cn_voice_connection_lost(), {id: "voice-join"});
        return;
      }
      restartedAtRef.current = Date.now();
      void join(current);
    };
  }, [join, leave]);

  // Hang up when leaving the workspace, including a call whose code is still loading (see
  // createEngine).
  useEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
      engineRef.current?.close();
      engineRef.current = null;
      const warmed = warmRef.current;
      warmRef.current = null;
      if (warmed) {
        clearTimeout(warmed.discard);
        void warmed.engine.then(created => created?.close());
      }
    };
  }, []);

  const value = useMemo<VoiceContextValue>(
    () => ({
      rooms,
      speaking,
      me,
      room,
      engine,
      muted,
      camera,
      screen,
      talkingWhileMuted: muted && selfSpeaking,
      join,
      leave,
      warm,
      unmute,
      mute: () => engine?.mic.stopBroadcasting(),
      toggleCamera: () => {
        if (!camera) trackEvent("voice_camera_started");
        engine?.camera.toggleBroadcasting();
      },
      toggleScreen: () => {
        if (!screen) trackEvent("voice_screen_share_started");
        engine?.screenshare.toggleBroadcasting();
      },
    }),
    [
      rooms,
      speaking,
      me,
      room,
      engine,
      muted,
      camera,
      screen,
      selfSpeaking,
      join,
      leave,
      warm,
      unmute,
    ]
  );

  return (
    <VoiceContext value={value}>
      {children}
      {/* Teammates' voices play through this (partytracks' audio sink). */}
      {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- live call audio has no captions. */}
      <audio ref={audioRef} autoPlay hidden />
    </VoiceContext>
  );
}

export function useVoice() {
  const voice = useContext(VoiceContext);
  if (!voice) throw new Error("useVoice must be used within a VoiceProvider");
  return voice;
}
