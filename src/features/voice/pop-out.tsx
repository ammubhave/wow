import {Button, type ButtonProps} from "@heroui/react";
import {
  MicIcon,
  MicOffIcon,
  MonitorUpIcon,
  PhoneOffIcon,
  PictureInPicture2Icon,
  VideoIcon,
  VideoOffIcon,
} from "lucide-react";
import {type ReactNode, useSyncExternalStore} from "react";
import {cn} from "tailwind-variants";

import {IconButton} from "@/components/icon-button";
import {m} from "@/paraglide/messages";

import {useVoice} from "./voice-provider";

/*
 * The call in a small always-on-top window, so it stays in reach in another tab (the Google
 * Sheet, say). Chrome's Document Picture-in-Picture gives a real window the call's own React tree
 * renders into (CallBar portals its video and controls there); elsewhere, the focused video alone
 * can go picture-in-picture. Neither works in the extension's sidebar (Document PiP needs a
 * top-level page, and the sidebar shows no videos), so there's no button there.
 */

type DocumentPictureInPicture = {
  requestWindow: (options?: {width?: number; height?: number}) => Promise<Window>;
};

const documentPip = (): DocumentPictureInPicture | undefined => {
  if (typeof window === "undefined" || window.top !== window) return undefined;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Chrome 116+, not in TS's DOM types yet.
  return (window as {documentPictureInPicture?: DocumentPictureInPicture}).documentPictureInPicture;
};

type PopOutState = {
  /** The pop-out window, while open. */
  window: Window | null;
  /** The video to show picture-in-picture where there's no Document PiP (see setPopOutVideo). */
  video: HTMLVideoElement | null;
};

let state: PopOutState = {window: null, video: null};
const listeners = new Set<() => void>();
function setState(next: Partial<PopOutState>) {
  state = {...state, ...next};
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const NOTHING: PopOutState = {window: null, video: null};

export const usePopOut = () =>
  useSyncExternalStore(
    subscribe,
    () => state,
    () => NOTHING
  );

/** The video the fallback shows picture-in-picture (CallBar keeps it to the focused one). */
export function setPopOutVideo(video: HTMLVideoElement | null) {
  if (state.video !== video) setState({video});
}

/**
 * Gives the pop-out window the page's look: its stylesheets (the rules themselves, or a link where
 * they can't be read) and the root element's theme, direction and accent, kept in step as they
 * change. Returns a stop function.
 */
function mirrorPage(target: Window) {
  for (const sheet of document.styleSheets) {
    try {
      const style = target.document.createElement("style");
      style.textContent = Array.from(sheet.cssRules, rule => rule.cssText).join("\n");
      target.document.head.appendChild(style);
    } catch {
      if (!sheet.href) continue;
      const link = target.document.createElement("link");
      link.rel = "stylesheet";
      link.href = sheet.href;
      target.document.head.appendChild(link);
    }
  }
  const copyRoot = () => {
    const from = document.documentElement;
    const to = target.document.documentElement;
    for (const {name} of Array.from(to.attributes))
      if (!from.hasAttribute(name)) to.removeAttribute(name);
    for (const {name, value} of from.attributes) to.setAttribute(name, value);
    target.document.body.className = document.body.className;
  };
  copyRoot();
  target.document.title = document.title;
  const observer = new MutationObserver(copyRoot);
  observer.observe(document.documentElement, {attributes: true});
  return () => observer.disconnect();
}

async function openPopOut() {
  const pip = documentPip();
  if (pip) {
    const opened = await pip.requestWindow({width: 420, height: 320});
    const stop = mirrorPage(opened);
    opened.addEventListener("pagehide", () => {
      stop();
      if (state.window === opened) setState({window: null});
    });
    setState({window: opened});
    return;
  }
  await state.video?.requestPictureInPicture();
}

/** Closes the pop-out window, or ends the video's picture-in-picture. */
export function closePopOut() {
  state.window?.close();
  if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => {});
}

/**
 * Pops the call out (or back in). Only where it can work: Document PiP, or a video to show
 * picture-in-picture.
 */
export function PopOutButton(props: Omit<ButtonProps, "isIconOnly" | "aria-label" | "onPress">) {
  const popOut = usePopOut();
  const canVideoPip =
    typeof document !== "undefined" && document.pictureInPictureEnabled && popOut.video !== null;
  if (!documentPip() && !canVideoPip) return null;
  const isOpen = popOut.window !== null;
  const label = isOpen ? m.core_voice_pop_in() : m.core_voice_pop_out();
  return (
    <IconButton
      {...props}
      size="sm"
      variant={isOpen ? "secondary" : "ghost"}
      aria-pressed={isOpen}
      label={label}
      onPress={() =>
        isOpen
          ? closePopOut()
          : void openPopOut().catch((error: unknown) => console.error("Couldn't pop out", error))
      }>
      <PictureInPicture2Icon />
    </IconButton>
  );
}

/** A control in the pop-out window: named by a native title, as tooltips open in the main page. */
function WindowButton({
  label,
  onPress,
  isActive = false,
  variant = "secondary",
  children,
}: {
  label: string;
  onPress: () => void;
  isActive?: boolean;
  variant?: "secondary" | "danger" | "tertiary";
  children: ReactNode;
}) {
  return (
    <span title={label} className="contents">
      <Button
        isIconOnly
        size="sm"
        variant={variant}
        aria-label={label}
        aria-pressed={isActive}
        onPress={onPress}>
        {children}
      </Button>
    </span>
  );
}

/**
 * What the pop-out window shows: the call's video (`children`, the same view as the page's) or
 * who's in it, and mute, camera, screen and leave. Sharing your screen from here uses your last
 * quality choice (the picker is a popover, which would open in the main page).
 */
export function PopOutCall({
  label,
  hasVideo,
  people,
  children,
}: {
  label: string;
  hasVideo: boolean;
  /** Who's in the call, for a window with no video. */
  people: ReactNode;
  children: ReactNode;
}) {
  const voice = useVoice();
  const room = voice.room;
  if (!room) return null;
  return (
    <div className="bg-background text-foreground flex h-dvh flex-col gap-2 p-2">
      <div className="flex min-h-0 flex-1 flex-col">
        {hasVideo ? (
          children
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2">
            <span className="truncate text-sm font-medium">{label}</span>
            {people}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center justify-center gap-1">
        <WindowButton
          label={voice.muted ? m.core_voice_unmute() : m.core_voice_mute()}
          onPress={voice.muted ? () => void voice.unmute(room) : voice.mute}
          isActive={!voice.muted}>
          {voice.muted ? <MicOffIcon /> : <MicIcon className="text-success" />}
        </WindowButton>
        <WindowButton
          label={voice.camera ? m.core_voice_camera_off() : m.core_voice_camera_on()}
          onPress={voice.toggleCamera}
          isActive={voice.camera}>
          {voice.camera ? <VideoIcon className="text-success" /> : <VideoOffIcon />}
        </WindowButton>
        <WindowButton
          label={voice.screen ? m.core_voice_stop_sharing() : m.core_voice_share_screen()}
          onPress={voice.toggleScreen}
          isActive={voice.screen}>
          <MonitorUpIcon className={cn(voice.screen && "text-success")} />
        </WindowButton>
        <WindowButton label={m.core_voice_leave_call()} onPress={voice.leave} variant="danger">
          <PhoneOffIcon />
        </WindowButton>
      </div>
    </div>
  );
}
