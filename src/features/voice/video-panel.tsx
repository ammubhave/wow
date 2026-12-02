import {Button} from "@heroui/react";
import {LayoutGridIcon, MaximizeIcon, MicIcon, MicOffIcon} from "lucide-react";
import {useSyncExternalStore} from "react";
import {type BehaviorSubject, type Observable, ReplaySubject, share, timer} from "rxjs";
import {cn} from "tailwind-variants";

import {IconButton, IconTooltip} from "@/components/icon-button";
import {m} from "@/paraglide/messages";
import type {VoiceTrack} from "@/server/voice";

import type {VoiceEngine} from "./engine";
import {Video} from "./media";
import {CAMERA_PRESETS, megabits} from "./video-quality";
import {useVoice} from "./voice-provider";

/** One video in the call: a teammate's camera or screen, or your own camera. */
export type VideoTileData = {
  key: string;
  label: string;
  isScreen: boolean;
  /** Whose it is, for their mic and speaking state. */
  connectionId: string;
  muted: boolean;
  /** A teammate's track to pull; none for your own camera, shown straight from the device. */
  track?: VoiceTrack;
};

/**
 * Pulled videos, shared by every tile showing them and kept a moment after the last one goes: a
 * tile moving between the grid, the focus and the strip (or into the pop-out window) remounts,
 * and shouldn't pull the video from the SFU again (each pull is billed, and takes a while).
 */
const pulls = new WeakMap<VoiceEngine, Map<string, Observable<MediaStreamTrack>>>();
function pulled(engine: VoiceEngine, track: VoiceTrack) {
  let byTrack = pulls.get(engine);
  if (!byTrack) {
    byTrack = new Map();
    pulls.set(engine, byTrack);
  }
  const key = `${track.sessionId}/${track.trackName}`;
  let track$ = byTrack.get(key);
  if (!track$) {
    track$ = engine
      .pull(track)
      .pipe(share({connector: () => new ReplaySubject(1), resetOnRefCountZero: () => timer(2000)}));
    byTrack.set(key, track$);
  }
  return track$;
}

/** The current value of an engine setting, kept up to date. */
export function useBehavior<T>(subject: BehaviorSubject<T>) {
  return useSyncExternalStore(
    onChange => {
      const subscription = subject.subscribe(onChange);
      return () => subscription.unsubscribe();
    },
    () => subject.value
  );
}

/** Whether you send HD video: on your own camera's tile, as that's where you see what you send. */
function CameraQualityToggle({engine}: {engine: VoiceEngine}) {
  const quality = useBehavior(engine.cameraQuality$);
  const isHd = quality === "hd";
  const label = isHd
    ? m.core_voice_camera_hd_off()
    : m.core_voice_camera_hd_on({mbps: megabits(CAMERA_PRESETS.hd)});
  return (
    <IconTooltip label={label}>
      <Button
        size="sm"
        variant={isHd ? "primary" : "secondary"}
        aria-pressed={isHd}
        aria-label={label}
        className="h-6 min-w-0 px-1.5 text-[10px] font-semibold"
        onPress={() => engine.setCameraQuality(isHd ? "standard" : "hd")}>
        HD
      </Button>
    </IconTooltip>
  );
}

function VideoTile({
  tile,
  size,
  onSelect,
  isPopOut,
}: {
  tile: VideoTileData;
  /** Big (focused), a grid cell, or a thumbnail in the strip under the focused one. */
  size: "focus" | "grid" | "thumb";
  onSelect: () => void;
  isPopOut: boolean;
}) {
  const voice = useVoice();
  const engine = voice.engine!;
  const isSpeaking = voice.speaking.has(tile.connectionId);
  const track$ = tile.track ? pulled(engine, tile.track) : engine.camera.broadcastTrack$;
  const isFocused = size === "focus";
  const selectLabel = isFocused
    ? m.core_voice_back_to_grid()
    : m.core_voice_focus({label: tile.label});
  return (
    <div
      data-video-tile={isFocused ? "focus" : "other"}
      className={cn(
        "group bg-default relative overflow-hidden rounded-md ring-offset-1 transition-shadow",
        isSpeaking && "ring-success ring-2",
        size === "focus" && (isPopOut ? "min-h-0 flex-1" : "aspect-video w-full"),
        size === "grid" && cn("aspect-video", tile.isScreen && "col-span-full"),
        size === "thumb" && "aspect-video w-28 shrink-0 sm:w-36"
      )}>
      <Video
        track$={track$}
        className={cn("size-full", tile.track ? "object-contain" : "object-cover")}
        mirrored={!tile.track}
      />
      {/* The whole tile picks it (the buttons on top keep their own). */}
      <button
        type="button"
        aria-label={selectLabel}
        title={selectLabel}
        className="focus-visible:ring-focus absolute inset-0 cursor-pointer focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
        onClick={onSelect}
      />
      <span
        className={cn(
          "pointer-events-none absolute start-1 bottom-1 flex max-w-[calc(100%-0.5rem)] items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-white",
          size === "thumb" ? "text-[10px]" : "text-xs"
        )}>
        {tile.muted ? (
          <MicOffIcon
            className="size-3 shrink-0 text-white/70"
            aria-label={m.core_voice_state_muted()}
          />
        ) : (
          <MicIcon
            className={cn("size-3 shrink-0", isSpeaking && "text-success")}
            aria-label={isSpeaking ? m.core_voice_state_speaking() : m.core_voice_state_unmuted()}
          />
        )}
        <span className="truncate">{tile.label}</span>
      </span>
      <div className="absolute end-1 top-1 flex gap-1">
        {!tile.track && size !== "thumb" && <CameraQualityToggle engine={engine} />}
        {isFocused && tile.isScreen && !isPopOut && <FullscreenButton label={tile.label} />}
        {isFocused && (
          <IconButton
            size="sm"
            variant="secondary"
            label={m.core_voice_back_to_grid()}
            // Always shown on touch screens, which can't hover.
            className="opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
            onPress={onSelect}>
            <LayoutGridIcon />
          </IconButton>
        )}
      </div>
    </div>
  );
}

function FullscreenButton({label}: {label: string}) {
  return (
    <IconButton
      size="sm"
      variant="secondary"
      label={m.core_voice_fullscreen({label})}
      className="opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
      onPress={event => void event.target.closest("[data-video-tile]")?.requestFullscreen()}>
      <MaximizeIcon />
    </IconButton>
  );
}

/**
 * The call's videos: a grid, or one big (see focus.ts) with the rest in a strip under it. Click a
 * tile to make it big; click the big one (or its grid button) to go back to the grid.
 */
export function VideoPanel({
  tiles,
  focusedKey,
  onFocus,
  isPopOut = false,
}: {
  tiles: VideoTileData[];
  focusedKey: string | null;
  /** A tile to make big, or null for the grid. */
  onFocus: (key: string | null) => void;
  /** In the pop-out window: fills it, and no fullscreen (it has its own window). */
  isPopOut?: boolean;
}) {
  const focused = tiles.find(tile => tile.key === focusedKey);
  if (!focused) {
    return (
      <div
        className={cn(
          "grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2",
          isPopOut && "min-h-0 flex-1 content-start overflow-y-auto"
        )}>
        {tiles.map(tile => (
          <VideoTile
            key={tile.key}
            tile={tile}
            size="grid"
            isPopOut={isPopOut}
            onSelect={() => onFocus(tile.key)}
          />
        ))}
      </div>
    );
  }
  const others = tiles.filter(tile => tile !== focused);
  return (
    <div className={cn("flex flex-col gap-2", isPopOut && "min-h-0 flex-1")}>
      <VideoTile
        key={focused.key}
        tile={focused}
        size="focus"
        isPopOut={isPopOut}
        onSelect={() => onFocus(null)}
      />
      {others.length > 0 && (
        <div className="flex shrink-0 gap-2 overflow-x-auto pb-1">
          {others.map(tile => (
            <VideoTile
              key={tile.key}
              tile={tile}
              size="thumb"
              isPopOut={isPopOut}
              onSelect={() => onFocus(tile.key)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
