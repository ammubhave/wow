import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {
  isTypingTarget,
  PUSH_TO_TALK_RELEASE_MS,
  talkKeyLabel,
  voiceShortcut,
  watchPushToTalk,
} from "./voice-keys";

const input = {tagName: "INPUT", isContentEditable: false};
const editor = {tagName: "DIV", isContentEditable: true};
const body = {tagName: "BODY", isContentEditable: false};

/** A key event as the window would see it (its target is whatever had focus). */
const key = (type: "keydown" | "keyup", code: string, target: object = body) => ({
  type,
  code,
  target,
});

/** Stands in for the window: hands listeners the events given, targets and all. */
class FakeWindow extends EventTarget {
  #listeners = new Map<string, Set<(event: Event) => void>>();
  override addEventListener(type: string, listener: (event: Event) => void) {
    this.#listeners.set(type, (this.#listeners.get(type) ?? new Set()).add(listener));
  }
  override removeEventListener(type: string, listener: (event: Event) => void) {
    this.#listeners.get(type)?.delete(listener);
  }
  override dispatchEvent(event: {type: string}) {
    for (const listener of this.#listeners.get(event.type) ?? []) listener(event as Event);
    return true;
  }
}

const shortcut = (changes: Partial<Parameters<typeof voiceShortcut>[0]>) =>
  voiceShortcut({
    code: "KeyM",
    key: "M",
    ctrlKey: true,
    metaKey: false,
    shiftKey: true,
    altKey: false,
    repeat: false,
    target: null,
    ...changes,
  });

describe("isTypingTarget", () => {
  it("is true for text fields and editable content, not the page", () => {
    expect(isTypingTarget(input as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget({tagName: "textarea"} as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget(editor as unknown as EventTarget)).toBe(true);
    expect(isTypingTarget(body as unknown as EventTarget)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe("voiceShortcut", () => {
  it("is mute for Ctrl/Cmd+Shift+M and deafen for Ctrl/Cmd+Shift+D", () => {
    expect(shortcut({})).toBe("mute");
    expect(shortcut({ctrlKey: false, metaKey: true})).toBe("mute");
    expect(shortcut({code: "KeyD", key: "D"})).toBe("deafen");
  });

  it("goes by the key's place on other layouts", () => {
    expect(shortcut({code: "KeyM", key: "ة"})).toBe("mute");
  });

  it("needs both modifiers, and ignores Alt, repeats and typing", () => {
    expect(shortcut({shiftKey: false})).toBeNull();
    expect(shortcut({ctrlKey: false})).toBeNull();
    expect(shortcut({altKey: true})).toBeNull();
    expect(shortcut({repeat: true})).toBeNull();
    expect(shortcut({target: input as unknown as EventTarget})).toBeNull();
    expect(shortcut({code: "KeyK", key: "K"})).toBeNull();
  });
});

describe("watchPushToTalk", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens on the key, and closes a moment after it's let go", () => {
    const target = new FakeWindow();
    const changes: boolean[] = [];
    watchPushToTalk(target, "Backquote", held => changes.push(held));
    target.dispatchEvent(key("keydown", "Backquote"));
    // Held down, the key repeats.
    target.dispatchEvent(key("keydown", "Backquote"));
    expect(changes).toEqual([true]);
    target.dispatchEvent(key("keyup", "Backquote"));
    vi.advanceTimersByTime(PUSH_TO_TALK_RELEASE_MS - 1);
    expect(changes).toEqual([true]);
    vi.advanceTimersByTime(1);
    expect(changes).toEqual([true, false]);
  });

  it("stays open when the key is pressed again before the release", () => {
    const target = new FakeWindow();
    const changes: boolean[] = [];
    watchPushToTalk(target, "Backquote", held => changes.push(held));
    target.dispatchEvent(key("keydown", "Backquote"));
    target.dispatchEvent(key("keyup", "Backquote"));
    vi.advanceTimersByTime(100);
    target.dispatchEvent(key("keydown", "Backquote"));
    vi.advanceTimersByTime(1000);
    expect(changes).toEqual([true]);
  });

  it("ignores other keys and typing in a text field", () => {
    const target = new FakeWindow();
    const changes: boolean[] = [];
    watchPushToTalk(target, "Backquote", held => changes.push(held));
    target.dispatchEvent(key("keydown", "KeyA"));
    target.dispatchEvent(key("keydown", "Backquote", input));
    target.dispatchEvent(key("keydown", "Backquote", editor));
    expect(changes).toEqual([]);
  });

  it("lets go at once when the page loses focus, and when stopped", () => {
    const target = new FakeWindow();
    const changes: boolean[] = [];
    const stop = watchPushToTalk(target, "Backquote", held => changes.push(held));
    target.dispatchEvent(key("keydown", "Backquote"));
    target.dispatchEvent({type: "blur"});
    expect(changes).toEqual([true, false]);
    target.dispatchEvent(key("keydown", "Backquote"));
    stop();
    expect(changes).toEqual([true, false, true, false]);
    target.dispatchEvent(key("keydown", "Backquote"));
    expect(changes).toHaveLength(4);
  });
});

describe("talkKeyLabel", () => {
  it("names letters, space and named keys", () => {
    expect(talkKeyLabel({key: "`", code: "Backquote"})).toBe("`");
    expect(talkKeyLabel({key: "v", code: "KeyV"})).toBe("V");
    expect(talkKeyLabel({key: " ", code: "Space"})).toBe("Space");
    expect(talkKeyLabel({key: "CapsLock", code: "CapsLock"})).toBe("CapsLock");
    expect(talkKeyLabel({key: "Dead", code: "Quote"})).toBe("Quote");
  });
});
