import {Avatar, Badge, Button, Chip, Tooltip} from "@heroui/react";
import {useParams} from "@tanstack/react-router";
import {
  HeadphoneOffIcon,
  HeadphonesIcon,
  MaximizeIcon,
  MicIcon,
  MicOffIcon,
  MonitorUpIcon,
  PanelBottomCloseIcon,
  PanelBottomOpenIcon,
  PhoneOffIcon,
  SettingsIcon,
  VideoIcon,
  VideoOffIcon,
  VolumeXIcon,
} from "lucide-react";
import {type ReactNode, useMemo, useRef, useState} from "react";
import {share} from "rxjs";
import {cn} from "tailwind-variants";

import {IconTooltip} from "@/components/icon-button";
import {UserHoverCard, userAvatarSrc, userInitials} from "@/components/user-hover-card";
import {AwardBadges} from "@/features/awards/awards-provider";
import {useWorkspace, voiceRoomsQueryKey, voiceSpeakingQueryKey} from "@/hooks/use-workspace";
import {authClient} from "@/lib/auth-client";
import {endSide} from "@/lib/direction";
import {m} from "@/paraglide/messages";
import {VOICE_LOBBY, type VoiceParticipant, type VoiceTrack, type VoiceUser} from "@/server/voice";

import {RemoteAudio, Video} from "./media";
import {OnContextMenu, ParticipantVolume} from "./participant-volume";
import {usePushed, useVoice} from "./voice-provider";
import {useUserVolume} from "./voice-settings";
import {VoiceSettingsDialog} from "./voice-settings-entry";

const NO_ROOMS: Record<string, VoiceParticipant[]> = {};
const NO_SPEAKERS: string[] = [];

function IconButton({
  label,
  onPress,
  children,
  variant = "ghost",
  isActive = false,
  keyShortcuts,
}: {
  label: string;
  onPress: () => void;
  children: ReactNode;
  variant?: "ghost" | "danger";
  isActive?: boolean;
  /** For assistive technology, as aria-keyshortcuts has it (see voice-keys.ts). */
  keyShortcuts?: string;
}) {
  return (
    <Tooltip delay={300}>
      <Tooltip.Trigger>
        <Button
          isIconOnly
          size="sm"
          variant={isActive ? "secondary" : variant}
          aria-label={label}
          aria-pressed={isActive}
          aria-keyshortcuts={keyShortcuts}
          onPress={onPress}>
          {children}
        </Button>
      </Tooltip.Trigger>
      <Tooltip.Content>{label}</Tooltip.Content>
    </Tooltip>
  );
}

function useRoomLabel(room: string | null) {
  const workspace = useWorkspace();
  if (room === null || room === VOICE_LOBBY) return m.core_voice_room_lobby();
  for (const round of workspace.rounds) {
    const puzzle = round.puzzles.find(p => p.id === room);
    if (puzzle) return puzzle.name;
  }
  return m.core_voice_room_voice();
}

/** Your call controls: mic, deafen, camera, screen, settings, and leave. */
function CallControls({room}: {room: string}) {
  const voice = useVoice();
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  if (voice.room !== room) {
    // Not in this room: listen in, or jump straight to talking (which moves you here). Pointing at
    // either gets the call connection ready, so the click joins near instantly.
    return (
      <div
        className="flex shrink-0 items-center gap-0.5"
        onPointerEnter={voice.warm}
        onFocus={voice.warm}>
        <IconButton label={m.core_voice_listen_in()} onPress={() => void voice.join(room)}>
          <HeadphonesIcon />
        </IconButton>
        <IconButton label={m.core_voice_join_and_talk()} onPress={() => void voice.unmute(room)}>
          <MicOffIcon />
        </IconButton>
      </div>
    );
  }
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <IconButton
        label={voice.muted ? m.core_voice_unmute() : m.core_voice_mute()}
        onPress={voice.muted ? () => void voice.unmute(room) : voice.mute}
        isActive={!voice.muted}
        keyShortcuts="Control+Shift+M Meta+Shift+M">
        {voice.muted ? <MicOffIcon /> : <MicIcon className="text-success" />}
      </IconButton>
      <IconButton
        label={voice.deafened ? m.core_voice_undeafen() : m.core_voice_deafen()}
        onPress={voice.toggleDeafen}
        variant={voice.deafened ? "danger" : "ghost"}
        keyShortcuts="Control+Shift+D Meta+Shift+D">
        {voice.deafened ? <HeadphoneOffIcon /> : <HeadphonesIcon />}
      </IconButton>
      <IconButton
        label={voice.camera ? m.core_voice_camera_off() : m.core_voice_camera_on()}
        onPress={voice.toggleCamera}
        isActive={voice.camera}>
        {voice.camera ? <VideoIcon className="text-success" /> : <VideoOffIcon />}
      </IconButton>
      <IconButton
        label={voice.screen ? m.core_voice_stop_sharing() : m.core_voice_share_screen()}
        onPress={voice.toggleScreen}
        isActive={voice.screen}>
        <MonitorUpIcon className={cn(voice.screen && "text-success")} />
      </IconButton>
      <IconButton label={m.core_voice_settings_title()} onPress={() => setIsSettingsOpen(true)}>
        <SettingsIcon />
      </IconButton>
      <IconButton label={m.core_voice_leave_call()} onPress={voice.leave} variant="danger">
        <PhoneOffIcon />
      </IconButton>
      <VoiceSettingsDialog isOpen={isSettingsOpen} onOpenChange={setIsSettingsOpen} />
    </div>
  );
}

/** A person's chip: ringed while they talk, with their mic/camera/screen state if in the call. */
function PersonChip({
  user,
  call,
  isSpeaking,
  isElsewhere,
  canAdjust = false,
}: {
  user: VoiceUser;
  call: VoiceParticipant | undefined;
  isSpeaking: boolean;
  /** In this puzzle's call but not looking at the puzzle. */
  isElsewhere: boolean;
  /** Someone else in the call you're in: you can change how loud they are to you. */
  canAdjust?: boolean;
}) {
  const [isVolumeOpen, setIsVolumeOpen] = useState(false);
  const [volume] = useUserVolume(user.id);
  const isMutedForMe = canAdjust && volume.muted;
  const state = call
    ? [
        call.deafened && m.core_voice_state_deafened(),
        call.muted ? m.core_voice_state_muted() : m.core_voice_state_unmuted(),
        isMutedForMe && m.core_voice_state_muted_for_you(),
        call.camera && m.core_voice_state_camera_on(),
        call.screen && m.core_voice_state_sharing_screen(),
        isSpeaking && m.core_voice_state_speaking(),
      ]
        .filter(Boolean)
        .join(", ")
    : undefined;
  const chip = (
    <UserHoverCard user={user}>
      <Chip
        color={isElsewhere ? "default" : "success"}
        variant="soft"
        size="sm"
        className="cursor-default gap-1 ps-0.5"
        aria-label={state ? m.core_voice_person_state({name: user.name, state}) : user.name}>
        <Avatar
          size="sm"
          className={cn(
            "size-4 text-[8px] transition-shadow",
            isSpeaking && "ring-success ring-offset-surface animate-speaking ring-2 ring-offset-1"
          )}>
          <Avatar.Image src={userAvatarSrc(user)} alt="" />
          <Avatar.Fallback>{userInitials(user.name)}</Avatar.Fallback>
        </Avatar>
        <Chip.Label>{user.name}</Chip.Label>
        <AwardBadges userId={user.id} plain />
        {call &&
          (call.muted ? (
            <MicOffIcon className="text-muted size-3" aria-hidden />
          ) : (
            <MicIcon className={cn("size-3", isSpeaking && "text-success")} aria-hidden />
          ))}
        {call?.deafened && <HeadphoneOffIcon className="text-danger size-3" aria-hidden />}
        {isMutedForMe && <VolumeXIcon className="text-muted size-3" aria-hidden />}
        {call?.camera && <VideoIcon className="size-3" aria-hidden />}
        {call?.screen && <MonitorUpIcon className="size-3" aria-hidden />}
      </Chip>
    </UserHoverCard>
  );
  if (!canAdjust) return chip;
  return (
    <span className="inline-flex items-center">
      <OnContextMenu onOpen={() => setIsVolumeOpen(true)}>{chip}</OnContextMenu>
      <ParticipantVolume user={user} isOpen={isVolumeOpen} onOpenChange={setIsVolumeOpen} />
    </span>
  );
}

/**
 * Above a chat: who's here (looking at the puzzle, or on the board for the team chat) and who's in
 * the call (the puzzle's, or the lobby), with mic, camera, screen and speaking state visible
 * without joining, and your controls for it.
 */
export function PuzzleVoiceStrip({room, viewers}: {room: string; viewers: VoiceUser[]}) {
  const voice = useVoice();
  const participants = voice.rooms[room] ?? [];
  const callByUser = new Map(participants.map(p => [p.user.id, p]));
  const viewerIds = new Set(viewers.map(v => v.id));
  // People in the call who've wandered off to another page still belong here.
  const elsewhere = participants.filter(p => !viewerIds.has(p.user.id));
  const isSpeaking = (call: VoiceParticipant | undefined) =>
    call !== undefined && voice.speaking.has(call.connectionId);
  // Someone else in the call you're in (not you, here or in another tab).
  const myUserId = participants.find(p => p.connectionId === voice.me)?.user.id;
  const canAdjust = (call: VoiceParticipant | undefined) =>
    voice.room === room && call !== undefined && call.user.id !== myUserId;
  return (
    <div data-tour="voice-strip" className="flex items-start gap-2 px-2 py-2">
      <div className="flex max-h-25 min-w-0 flex-1 flex-row flex-wrap gap-0.5 overflow-y-auto">
        {viewers.map(user => {
          const call = callByUser.get(user.id);
          return (
            <PersonChip
              key={user.id}
              user={user}
              call={call}
              isSpeaking={isSpeaking(call)}
              isElsewhere={false}
              canAdjust={canAdjust(call)}
            />
          );
        })}
        {elsewhere.map(p => (
          <PersonChip
            key={p.connectionId}
            user={p.user}
            call={p}
            isSpeaking={isSpeaking(p)}
            isElsewhere
            canAdjust={canAdjust(p)}
          />
        ))}
      </div>
      <CallControls room={room} />
    </div>
  );
}

/** The lobby's headphones button (header): join to listen, with a count of who's there. */
export function LobbyButton() {
  const voice = useVoice();
  const participants = voice.rooms[VOICE_LOBBY] ?? [];
  const isHere = voice.room === VOICE_LOBBY;
  const anyoneTalking = participants.some(p => voice.speaking.has(p.connectionId));
  const names = participants.map(p => p.user.name).join(", ");
  const tooltip = isHere
    ? m.core_voice_leave_lobby()
    : participants.length > 0
      ? m.core_voice_listen_lobby_names({names})
      : m.core_voice_listen_lobby();
  return (
    // Pointing at it gets the call connection ready, so the click joins near instantly.
    <Badge.Anchor
      onPointerEnter={isHere ? undefined : voice.warm}
      onFocus={isHere ? undefined : voice.warm}>
      <Tooltip delay={300}>
        <Tooltip.Trigger>
          <Button
            data-tour="lobby"
            size="sm"
            isIconOnly
            variant={isHere ? "secondary" : "ghost"}
            aria-label={tooltip}
            aria-pressed={isHere}
            onPress={() => (isHere ? voice.leave() : void voice.join(VOICE_LOBBY))}>
            <HeadphonesIcon className={cn((isHere || anyoneTalking) && "text-success")} />
          </Button>
        </Tooltip.Trigger>
        <Tooltip.Content>{tooltip}</Tooltip.Content>
      </Tooltip>
      {participants.length > 0 && !isHere && (
        <Badge color="success" size="sm" placement={`top-${endSide()}`}>
          {participants.length}
        </Badge>
      )}
    </Badge.Anchor>
  );
}

const NO_PARTICIPANTS: VoiceParticipant[] = [];

/**
 * On the board: who's in this puzzle's call (pulsing while someone talks). Reads the cache
 * directly with selectors, so a row re-renders only when its own room changes, not whenever anyone
 * anywhere starts or stops talking.
 */
export function VoiceRoomBadge({room}: {room: string}) {
  const {workspaceSlug} = useParams({from: "/_workspace/$workspaceSlug"});
  const participants = usePushed(
    voiceRoomsQueryKey(workspaceSlug),
    NO_ROOMS,
    rooms => rooms[room] ?? NO_PARTICIPANTS
  );
  const anyoneTalking = usePushed(voiceSpeakingQueryKey(workspaceSlug), NO_SPEAKERS, ids =>
    participants.some(p => ids.includes(p.connectionId))
  );
  if (participants.length === 0) return null;
  const names = participants.map(p => p.user.name).join(", ");
  return (
    <Tooltip delay={300}>
      <Tooltip.Trigger>
        <span
          className={cn(
            "text-success inline-flex shrink-0 items-center gap-0.5",
            anyoneTalking && "animate-pulse"
          )}
          aria-label={m.core_voice_in_call({names})}>
          <HeadphonesIcon className="size-3.5" />
          <span className="text-xs tabular-nums">{participants.length}</span>
        </span>
      </Tooltip.Trigger>
      <Tooltip.Content>In voice: {names}</Tooltip.Content>
    </Tooltip>
  );
}

/** A teammate's camera or screen. Screens can go fullscreen. */
function RemoteVideo({
  track,
  label,
  isScreen,
}: {
  track: VoiceTrack;
  label: string;
  isScreen: boolean;
}) {
  const {engine} = useVoice();
  const containerRef = useRef<HTMLDivElement>(null);
  const track$ = useMemo(
    () => engine!.pull(track).pipe(share()),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- re-pull only when the track changes.
    [engine, track.sessionId, track.trackName]
  );
  return (
    <div
      ref={containerRef}
      className={cn(
        "group bg-default relative aspect-video overflow-hidden",
        isScreen && "col-span-full"
      )}>
      <Video track$={track$} className="size-full object-contain" />
      <span className="absolute start-1 bottom-1 rounded bg-black/60 px-1.5 py-0.5 text-xs text-white">
        {label}
      </span>
      {isScreen && (
        <IconTooltip label={m.core_voice_fullscreen({label})}>
          <Button
            isIconOnly
            size="sm"
            variant="secondary"
            aria-label={m.core_voice_fullscreen({label})}
            // Always shown on touch screens, which can't hover.
            className="absolute end-1 top-1 opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100"
            onPress={() => void containerRef.current?.requestFullscreen()}>
            <MaximizeIcon />
          </Button>
        </IconTooltip>
      )}
    </div>
  );
}

/**
 * While you're in a call: plays the room, shows cameras and shared screens, and (when you're not
 * looking at the call's puzzle, whose strip has the controls) a floating bar to control it.
 */
export function CallBar() {
  const voice = useVoice();
  const {engine, room, me} = voice;
  const {puzzleId} = useParams({strict: false});
  const label = useRoomLabel(room);
  const [isPanelOpen, setIsPanelOpen] = useState(true);
  const sessionUserId = authClient.useSession().data?.user.id;

  if (!room || !engine) return null;
  const participants = voice.rooms[room] ?? [];
  const others = participants.filter(p => p.connectionId !== me);
  // You, in this call from another tab or device too: never played here, or you'd hear yourself.
  const myUserId = sessionUserId ?? participants.find(p => p.connectionId === me)?.user.id;
  // Pulled only once the room lists you here: it refuses pulls from anyone it hasn't seen join
  // (partytracks would retry, after a growing wait).
  const isListed = participants.some(p => p.connectionId === me);
  const othersToHear = isListed ? others.filter(p => p.user.id !== myUserId) : [];
  const videos = (isListed ? others : []).flatMap(p => [
    ...(p.screen && p.tracks.screenVideo
      ? [{key: `${p.connectionId}-screen`, track: p.tracks.screenVideo, isScreen: true, p}]
      : []),
    ...(p.camera && p.tracks.camera
      ? [{key: `${p.connectionId}-camera`, track: p.tracks.camera, isScreen: false, p}]
      : []),
  ]);
  const hasMedia = videos.length > 0 || voice.camera;
  const showControls = room !== puzzleId;

  return (
    <>
      {othersToHear.map(p => (
        <RemoteAudio key={p.connectionId} participant={p} />
      ))}
      {/* Under the header (z-40), so its open menu covers the bar; above the page's own layers. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-12 z-30 flex flex-col items-center gap-2 px-4">
        {hasMedia && isPanelOpen && (
          <div className="bg-overlay pointer-events-auto grid max-h-[60vh] w-full max-w-2xl grid-cols-2 gap-2 overflow-y-auto p-2 shadow-lg">
            {videos.map(v => (
              <RemoteVideo
                key={v.key}
                track={v.track}
                isScreen={v.isScreen}
                label={v.isScreen ? m.core_voice_screen_of({name: v.p.user.name}) : v.p.user.name}
              />
            ))}
            {voice.camera && (
              <div className="bg-default relative aspect-video overflow-hidden">
                <Video
                  track$={engine.camera.broadcastTrack$}
                  className="size-full object-cover"
                  mirrored
                />
                <span className="absolute start-1 bottom-1 rounded bg-black/60 px-1.5 py-0.5 text-xs text-white">
                  {m.core_voice_you()}
                </span>
              </div>
            )}
          </div>
        )}
        {voice.talkingWhileMuted && (
          <output className="bg-overlay text-warning pointer-events-auto rounded-full px-3 py-1 text-xs shadow-md">
            {m.core_voice_you_are_muted()}
          </output>
        )}
        {(showControls || hasMedia) && (
          <div className="bg-overlay pointer-events-auto flex items-center gap-2 rounded-full py-1 ps-3 pe-1 shadow-lg">
            <HeadphonesIcon className="text-success size-4 shrink-0" />
            <span className="max-w-40 truncate text-sm font-medium" title={label}>
              {label}
            </span>
            <div className="flex -space-x-1.5">
              {participants.slice(0, 5).map(p => (
                <Avatar
                  key={p.connectionId}
                  size="sm"
                  className={cn(
                    "ring-surface size-6 ring-2 transition-shadow",
                    voice.speaking.has(p.connectionId) && "ring-success animate-speaking"
                  )}>
                  <Avatar.Image src={userAvatarSrc(p.user)} alt={p.user.name} />
                  <Avatar.Fallback>{userInitials(p.user.name)}</Avatar.Fallback>
                </Avatar>
              ))}
              {participants.length > 5 && (
                <span className="text-muted ps-2.5 text-xs tabular-nums">
                  +{participants.length - 5}
                </span>
              )}
            </div>
            {showControls && <CallControls room={room} />}
            {hasMedia && (
              <IconButton
                label={isPanelOpen ? m.core_voice_hide_video() : m.core_voice_show_video()}
                onPress={() => setIsPanelOpen(open => !open)}>
                {isPanelOpen ? <PanelBottomCloseIcon /> : <PanelBottomOpenIcon />}
              </IconButton>
            )}
          </div>
        )}
      </div>
    </>
  );
}
