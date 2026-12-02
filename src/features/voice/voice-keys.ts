/*
 * The call's keyboard: push to talk, and the mute and deafen shortcuts. They only work while this
 * page (or the extension's sidebar) has focus: a web page can't hear keys pressed in other apps.
 * None of them fire while you're typing (chat, a sheet, a search box).
 */

/** How long the mic stays open after the push-to-talk key is let go, so the last word isn't cut. */
export const PUSH_TO_TALK_RELEASE_MS = 200;

/** Whether a key event's target takes typing: a text field, a select or editable content. */
export function isTypingTarget(target: EventTarget | null) {
  if (target === null || typeof target !== "object") return false;
  const element = target as Partial<HTMLElement>;
  if (element.isContentEditable) return true;
  const tag = element.tagName?.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

type KeyEventLike = Pick<
  KeyboardEvent,
  "code" | "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "repeat" | "target"
>;

/**
 * The call shortcut a key press is, if any: Ctrl+Shift+M (⌘⇧M on a Mac) toggles mute, and
 * Ctrl+Shift+D (⌘⇧D) toggles deafen. By the key's place as well as its letter, for layouts (like
 * Arabic's) where it isn't "m" or "d".
 */
export function voiceShortcut(event: KeyEventLike): "mute" | "deafen" | null {
  if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey || event.repeat) {
    return null;
  }
  if (isTypingTarget(event.target)) return null;
  const key = event.key.toLowerCase();
  if (event.code === "KeyM" || key === "m") return "mute";
  if (event.code === "KeyD" || key === "d") return "deafen";
  return null;
}

/**
 * Follows the push-to-talk key (by `code`) on `target` (the window): `onChange(true)` as it goes
 * down, and `onChange(false)` PUSH_TO_TALK_RELEASE_MS after it comes up (or at once if the page
 * loses focus, when the key coming up can't be heard). Returns a function that stops (letting go).
 */
export function watchPushToTalk(
  target: EventTarget,
  code: string,
  onChange: (held: boolean) => void,
  releaseMs = PUSH_TO_TALK_RELEASE_MS
) {
  let held = false;
  let release: ReturnType<typeof setTimeout> | undefined;
  const set = (next: boolean) => {
    clearTimeout(release);
    release = undefined;
    if (next === held) return;
    held = next;
    onChange(held);
  };
  const isTalkKey = (event: Event) => "code" in event && event.code === code;
  const onKeyDown = (event: Event) => {
    if (!isTalkKey(event) || isTypingTarget(event.target)) return;
    // Held down, the key repeats: only the first press counts, but each one cancels a release.
    set(true);
  };
  const onKeyUp = (event: Event) => {
    if (!isTalkKey(event) || !held || release) return;
    release = setTimeout(() => set(false), releaseMs);
  };
  const onBlur = () => set(false);
  target.addEventListener("keydown", onKeyDown);
  target.addEventListener("keyup", onKeyUp);
  target.addEventListener("blur", onBlur);
  return () => {
    target.removeEventListener("keydown", onKeyDown);
    target.removeEventListener("keyup", onKeyUp);
    target.removeEventListener("blur", onBlur);
    set(false);
  };
}

/** A name for a key press to show for push to talk: its letter, or the key's own name. */
export function talkKeyLabel(event: Pick<KeyboardEvent, "key" | "code">) {
  if (event.key === " ") return "Space";
  if (event.key.length === 1) return event.key.toUpperCase();
  return event.key === "Unidentified" || event.key === "Dead" ? event.code : event.key;
}
