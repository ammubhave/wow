import {Avatar, Badge, Button, Chip, Tooltip} from "@heroui/react";
import {useParams} from "@tanstack/react-router";
import {
  HeadphoneOffIcon,
  HeadphonesIcon,
  MicIcon,
  MicOffIcon,
  MonitorUpIcon,
  PanelBottomCloseIcon,
  PanelBottomOpenIcon,
  PhoneOffIcon,
  SettingsIcon,
  ShieldIcon,
  VideoIcon,
  VideoOffIcon,
  VolumeXIcon,
} from "lucide-react";
import {type ReactNode, useEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {cn} from "tailwind-variants";

import {UserHoverCard, userAvatarSrc, userInitials} from "@/components/user-hover-card";
import {AwardBadges} from "@/features/awards/awards-provider";
import {useWorkspace, voiceRoomsQueryKey, voiceSpeakingQueryKey} from "@/hooks/use-workspace";
import {authClient} from "@/lib/auth-client";
import {endSide} from "@/lib/direction";
import {m} from "@/paraglide/messages";
import {VOICE_LOBBY, type VoiceParticipant, type VoiceUser} from "@/server/voice";

import {ConnectionIndicator} from "./connection-indicator";
import {AUTO_FOCUS, type FocusChoice, focusedTile, settleFocus} from "./focus";
import {RemoteAudio} from "./media";
import {OnContextMenu, ParticipantVolume} from "./participant-volume";
import {closePopOut, PopOutButton, PopOutCall, setPopOutVideo, usePopOut} from "./pop-out";
import {callRoomName} from "./room-name";
import {ScreenSharePicker} from "./screen-share-picker";
import {type VideoTileData, VideoPanel} from "./video-panel";
import {useCanModerateVoice, VoiceModerationItems} from "./voice-moderation";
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
  isDisabled = false,
  keyShortcuts,
}: {
  label: string;
  /** None when it opens a popover (whose trigger it is). */
  onPress?: () => void;
  children: ReactNode;
  variant?: "ghost" | "danger";
  isActive?: boolean;
  isDisabled?: boolean;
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
          isDisabled={isDisabled}
          onPress={onPress}>
          {children}
        </Button>
      </Tooltip.Trigger>
      <Tooltip.Content>{label}</Tooltip.Content>
    </Tooltip>
  );
}

function useRoomLabel(room: string | null) {
  return callRoomName(useWorkspace().rounds, room);
}

/** Your call controls: mic, deafen, camera, screen, settings, and leave. */
function CallControls({room}: {room: string}) {
  const voice = useVoice();
  const {moderation} = voice;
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
      {voice.engine && <ConnectionIndicator engine={voice.engine} />}
      {moderation ? (
        // Muted by a moderator: only one can lift it.
        <IconButton label={m.core_voice_server_muted_by({name: moderation.by})} isDisabled>
          <MicOffIcon className="text-danger" />
        </IconButton>
      ) : (
        <IconButton
          label={voice.muted ? m.core_voice_unmute() : m.core_voice_mute()}
          onPress={voice.muted ? () => void voice.unmute(room) : voice.mute}
          isActive={!voice.muted}
          keyShortcuts="Control+Shift+M Meta+Shift+M">
          {voice.muted ? <MicOffIcon /> : <MicIcon className="text-success" />}
        </IconButton>
      )}
      <IconButton
        label={
          moderation?.deafened
            ? m.core_voice_server_deafened_by({name: moderation.by})
            : voice.deafened
              ? m.core_voice_undeafen()
              : m.core_voice_deafen()
        }
        onPress={voice.toggleDeafen}
        isDisabled={moderation?.deafened}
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
      {voice.screen ? (
        <IconButton label={m.core_voice_stop_sharing()} onPress={voice.toggleScreen} isActive>
          <MonitorUpIcon className="text-success" />
        </IconButton>
      ) : (
        <ScreenSharePicker>
          <IconButton label={m.core_voice_share_screen()}>
            <MonitorUpIcon />
          </IconButton>
        </ScreenSharePicker>
      )}
      <PopOutButton />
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
  canModerate = false,
  room,
}: {
  user: VoiceUser;
  call: VoiceParticipant | undefined;
  isSpeaking: boolean;
  /** In this puzzle's call but not looking at the puzzle. */
  isElsewhere: boolean;
  /** Someone else in the call you're in: you can change how loud they are to you. */
  canAdjust?: boolean;
  /** Someone else in a call, and you own the workspace: you can moderate them. */
  canModerate?: boolean;
  /** The call shown. */
  room?: string;
}) {
  const [isVolumeOpen, setIsVolumeOpen] = useState(false);
  const [volume] = useUserVolume(user.id);
  const isMutedForMe = canAdjust && volume.muted;
  const state = call
    ? [
        call.serverDeafened
          ? m.core_voice_state_server_deafened()
          : call.serverMuted && m.core_voice_state_server_muted(),
        call.deafened && !call.serverDeafened && m.core_voice_state_deafened(),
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
        {call?.serverMuted && <ShieldIcon className="text-danger size-3" aria-hidden />}
        {call &&
          (call.muted ? (
            <MicOffIcon
              className={cn("size-3", call.serverMuted ? "text-danger" : "text-muted")}
              aria-hidden
            />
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
  if (!call || (!canAdjust && !canModerate)) return chip;
  return (
    <span className="inline-flex items-center">
      <OnContextMenu onOpen={() => setIsVolumeOpen(true)}>{chip}</OnContextMenu>
      <ParticipantVolume
        user={user}
        isOpen={isVolumeOpen}
        onOpenChange={setIsVolumeOpen}
        showVolume={canAdjust}>
        {canModerate && room && (
          <VoiceModerationItems
            room={room}
            participant={call}
            onDone={() => setIsVolumeOpen(false)}
          />
        )}
      </ParticipantVolume>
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
  // Owners can moderate anyone else in the call, whether or not they're in it.
  const isModerator = useCanModerateVoice();
  const sessionUserId = authClient.useSession().data?.user.id;
  const canModerate = (call: VoiceParticipant | undefined) =>
    isModerator && call !== undefined && call.user.id !== (sessionUserId ?? myUserId);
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
              canModerate={canModerate(call)}
              room={room}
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
            canModerate={canModerate(p)}
            room={room}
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

/** Who's in the call: their faces, ringed while they talk. */
function People({participants}: {participants: VoiceParticipant[]}) {
  const voice = useVoice();
  return (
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
        <span className="text-muted ps-2.5 text-xs tabular-nums">+{participants.length - 5}</span>
      )}
    </div>
  );
}

/**
 * While you're in a call: plays the room, shows cameras and shared screens (a grid, or one big:
 * see focus.ts), and (when you're not looking at the call's puzzle, whose strip has the controls)
 * a floating bar to control it. Popped out (pop-out.tsx), the videos move to that window instead:
 * showing them in both would pull each from the SFU twice.
 */
export function CallBar() {
  const voice = useVoice();
  const {engine, room, me} = voice;
  const {puzzleId} = useParams({strict: false});
  const label = useRoomLabel(room);
  const [isPanelOpen, setIsPanelOpen] = useState(true);
  // What you picked to see big, for this call only.
  const [focus, setFocus] = useState<{room: string | null; choice: FocusChoice}>({
    room,
    choice: AUTO_FOCUS,
  });
  const popOut = usePopOut();
  const panelRef = useRef<HTMLDivElement>(null);
  const sessionUserId = authClient.useSession().data?.user.id;

  // Leaving the call closes its pop-out.
  useEffect(() => {
    if (!room) closePopOut();
  }, [room]);
  // Where there's no pop-out window, the big video (or the first) goes picture-in-picture alone.
  useEffect(() => {
    const panel = panelRef.current;
    setPopOutVideo(
      panel?.querySelector<HTMLVideoElement>('[data-video-tile="focus"] video') ??
        panel?.querySelector("video") ??
        null
    );
  });
  useEffect(() => () => setPopOutVideo(null), []);

  if (!room || !engine) return null;
  const participants = voice.rooms[room] ?? [];
  const others = participants.filter(p => p.connectionId !== me);
  // You, in this call from another tab or device too: never played here, or you'd hear yourself.
  const myUserId = sessionUserId ?? participants.find(p => p.connectionId === me)?.user.id;
  // Pulled only once the room lists you here: it refuses pulls from anyone it hasn't seen join
  // (partytracks would retry, after a growing wait).
  const isListed = participants.some(p => p.connectionId === me);
  const othersToHear = isListed ? others.filter(p => p.user.id !== myUserId) : [];
  const tiles: VideoTileData[] = (isListed ? others : []).flatMap(p => [
    ...(p.screen && p.tracks.screenVideo
      ? [
          {
            key: `${p.connectionId}-screen`,
            track: p.tracks.screenVideo,
            isScreen: true,
            label: m.core_voice_screen_of({name: p.user.name}),
            connectionId: p.connectionId,
            muted: p.muted,
          },
        ]
      : []),
    ...(p.camera && p.tracks.camera
      ? [
          {
            key: `${p.connectionId}-camera`,
            track: p.tracks.camera,
            isScreen: false,
            label: p.user.name,
            connectionId: p.connectionId,
            muted: p.muted,
          },
        ]
      : []),
  ]);
  if (voice.camera) {
    tiles.push({
      key: "you",
      isScreen: false,
      label: m.core_voice_you(),
      connectionId: me ?? "",
      muted: voice.muted,
    });
  }
  const hasMedia = tiles.length > 0;
  const showControls = room !== puzzleId;

  const choice = focus.room === room ? focus.choice : AUTO_FOCUS;
  const settled = settleFocus(tiles, choice);
  // A picked tile that's gone (its camera turned off) goes back to automatic, for good.
  if (settled !== choice) setFocus({room, choice: settled});
  const focusedKey = focusedTile(tiles, settled);
  const onFocus = (key: string | null) =>
    setFocus({room, choice: key === null ? {kind: "grid"} : {kind: "tile", key}});
  const panel = (isPopOut: boolean) => (
    <VideoPanel tiles={tiles} focusedKey={focusedKey} onFocus={onFocus} isPopOut={isPopOut} />
  );

  return (
    <>
      {othersToHear.map(p => (
        <RemoteAudio key={p.connectionId} participant={p} />
      ))}
      {popOut.window &&
        createPortal(
          <PopOutCall
            label={label}
            hasVideo={hasMedia}
            people={<People participants={participants} />}>
            {panel(true)}
          </PopOutCall>,
          popOut.window.document.body
        )}
      {/* Under the header (z-40), so its open menu covers the bar; above the page's own layers. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-12 z-30 flex flex-col items-center gap-2 px-4">
        {hasMedia && isPanelOpen && !popOut.window && (
          <div
            ref={panelRef}
            className="bg-overlay pointer-events-auto max-h-[60vh] w-full max-w-2xl overflow-y-auto p-2 shadow-lg">
            {panel(false)}
          </div>
        )}
        {voice.talkingWhileMuted && (
          <output className="bg-overlay text-warning pointer-events-auto rounded-full px-3 py-1 text-xs shadow-md">
            {m.core_voice_you_are_muted()}
          </output>
        )}
        {(showControls || hasMedia || popOut.window) && (
          <div className="bg-overlay pointer-events-auto flex max-w-full items-center gap-2 rounded-full py-1 ps-3 pe-1 shadow-lg">
            <HeadphonesIcon className="text-success size-4 shrink-0" />
            <span className="max-w-40 min-w-0 truncate text-sm font-medium" title={label}>
              {label}
            </span>
            <People participants={participants} />
            {showControls ? <CallControls room={room} /> : <PopOutButton />}
            {hasMedia && !popOut.window && (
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
