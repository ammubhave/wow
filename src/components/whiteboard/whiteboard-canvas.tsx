// oxlint-disable-next-line import/no-unassigned-import -- Excalidraw's stylesheet, loaded with this lazy chunk.
import "@excalidraw/excalidraw/index.css";
import {
  CaptureUpdateAction,
  Excalidraw,
  MainMenu,
  reconcileElements,
  restoreElements,
} from "@excalidraw/excalidraw";
import type {RemoteExcalidrawElement} from "@excalidraw/excalidraw/data/reconcile";
import type {
  BinaryFileData,
  BinaryFiles,
  Collaborator,
  ExcalidrawImperativeAPI,
  SocketId,
} from "@excalidraw/excalidraw/types";
import {Button} from "@heroui/react";
import {useEffect, useRef, useState} from "react";
import {toast} from "sonner";

import {LoadingLine} from "@/components/page-skeletons";
import {useResolvedTheme} from "@/components/theme-provider";
import {useWorkspace} from "@/hooks/use-workspace";
import {useWebSocket} from "@/lib/use-websocket";
import {
  type KnownVersions,
  mergeNewest,
  rememberElements,
  setRoomElements,
  unsentElements,
} from "@/lib/whiteboard-elements";
import {m} from "@/paraglide/messages";
import {getLocale} from "@/paraglide/runtime";
import type {WhiteboardReceivedMessage, WhiteboardSentMessage} from "@/server/do/whiteboard";

/** Excalidraw's language for the app's (it loads its own translations, and lays out right to left for Arabic). */
const EXCALIDRAW_LANG: Partial<Record<ReturnType<typeof getLocale>, string>> = {
  zh: "zh-CN",
  ar: "ar-SA",
};

// Cost: every message to the room is billed, so strokes are batched and cursors throttled.
const ELEMENTS_FLUSH_MS = 200;
const POINTER_THROTTLE_MS = 100;
/** How long the first load may take before saying it's taking a while. */
const SLOW_LOAD_MS = 8000;
// The room refuses messages over 5000 elements (and very large ones), so big changes (a paste,
// or catching up after being offline) go out in several.
const MAX_ELEMENTS_PER_MESSAGE = 1000;
const MAX_MESSAGE_CHARS = 512 * 1024;
/** A teammate's image may not be uploaded yet (or the network blipped): tried again, backing off. */
const FILE_FETCH_ATTEMPTS = 6;
const FILE_RETRY_BASE_MS = 1000;

type Element = ReturnType<ExcalidrawImperativeAPI["getSceneElementsIncludingDeleted"]>[number];
type WireElement = {id: string; version: number; versionNonce: number};

// The room stores and relays Excalidraw's own element JSON untouched, so these are the only
// places its data is retyped between the wire and Excalidraw's branded types.
/* oxlint-disable typescript/no-unsafe-type-assertion */
const fromWire = (elements: unknown[]) => elements as RemoteExcalidrawElement[];
const toWire = (elements: readonly Element[]) => elements as unknown as WireElement[];
const asSocketId = (id: string) => id as SocketId;
const asFileData = (id: string, mimeType: string, dataURL: string): BinaryFileData => ({
  id: id as BinaryFileData["id"],
  mimeType: mimeType as BinaryFileData["mimeType"],
  dataURL: dataURL as BinaryFileData["dataURL"],
  created: Date.now(),
});
/* oxlint-enable typescript/no-unsafe-type-assertion */

async function dataUrlToBlob(dataURL: string) {
  return await (await fetch(dataURL)).blob();
}

async function blobToDataUrl(blob: Blob) {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error(m.cn_whiteboard_read_error()))
    );
    reader.addEventListener("error", () =>
      reject(reader.error ?? new Error(m.cn_whiteboard_read_error()))
    );
    reader.readAsDataURL(blob);
  });
}

/** The puzzle's shared Excalidraw whiteboard, synced through its WhiteboardRoom. */
export default function WhiteboardCanvas({puzzleId}: {puzzleId: string}) {
  const theme = useResolvedTheme();
  // An archived workspace's whiteboard can be looked at, not changed (the room refuses edits too).
  const isArchived = useWorkspace().archivedAt !== null;
  // Whether the room's first snapshot has come (the editor opens with it).
  const [isLoaded, setIsLoaded] = useState(false);

  // What the room already has, per element id: copies no newer than this aren't resent.
  const knownVersions = useRef<KnownVersions>(new Map());
  // The room's state and teammates' changes, until the editor has loaded the board: the snapshot
  // and whatever arrives before the editor reads its initial data are merged here (newest copy of
  // each element) and loaded together. Null once loaded; from then on they go into the scene.
  const pendingRemote = useRef<Map<string, RemoteExcalidrawElement> | null>(new Map());
  const collaborators = useRef(new Map<SocketId, Collaborator>());
  const peers = useRef(1);
  const uploadedFiles = useRef(new Set<string>());
  // Images this browser is uploading: their elements wait, so teammates don't fetch them too soon.
  const pendingUploads = useRef(new Set<string>());
  const requestedFiles = useRef(new Set<string>());
  const retryTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPointerAt = useRef(0);
  // Socket handlers run outside render, so they read the editor through a ref (set as soon as
  // Excalidraw makes it, which is before it has loaded the board: see pendingRemote).
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);

  // Reconnects when the workspace is archived or unarchived: the room decides on connecting
  // whether this connection may make changes.
  const {sendJsonMessage} = useWebSocket(
    `/api/whiteboard/${puzzleId}${isArchived ? "?archived" : ""}`,
    {
      shouldReconnect: () => true,
      // Pings the room, so a connection that died without closing (a laptop that slept, a network
      // that changed) is noticed and replaced in seconds, not minutes: edits sent into it are lost.
      keepAlive: true,
      // Nothing reads `lastMessage`; don't keep every message in React state.
      filter: () => false,
      onMessage: event => onServerMessage(JSON.parse(event.data)),
    }
  );
  const send = (message: WhiteboardSentMessage) => sendJsonMessage(message);

  /** Fetches one of the board's images, retrying while it may still be on its way. */
  const loadFile = async (fileId: string, attempt = 0) => {
    let status: number | null = null;
    try {
      const response = await fetch(`/api/whiteboard/${puzzleId}/files/${fileId}`);
      status = response.status;
      if (response.ok) {
        const blob = await response.blob();
        uploadedFiles.current.add(fileId);
        apiRef.current?.addFiles([asFileData(fileId, blob.type, await blobToDataUrl(blob))]);
        return;
      }
    } catch {
      // Offline, or the request failed: tried again below.
    }
    // A 404 is usually the uploader's upload still in flight; other 4xx won't change.
    const retryable = status === null || status === 404 || status >= 500;
    if (!retryable || attempt + 1 >= FILE_FETCH_ATTEMPTS) {
      // Asked for again if a teammate changes the image.
      requestedFiles.current.delete(fileId);
      return;
    }
    const timer = setTimeout(
      () => {
        retryTimers.current.delete(timer);
        void loadFile(fileId, attempt + 1);
      },
      FILE_RETRY_BASE_MS * 2 ** attempt
    );
    retryTimers.current.add(timer);
  };

  /** Fetches images that teammates pasted and this browser doesn't have yet. */
  const loadMissingFiles = (elements: readonly Element[]) => {
    const current = apiRef.current;
    if (!current) return;
    const have = current.getFiles();
    for (const element of elements) {
      if (element.type !== "image" || !element.fileId || element.isDeleted) continue;
      const fileId = element.fileId;
      if (have[fileId] || requestedFiles.current.has(fileId)) continue;
      requestedFiles.current.add(fileId);
      void loadFile(fileId);
    }
  };

  /**
   * Excalidraw's initial data, which it reads once, some time after it has made its API, and
   * replaces its scene with. Everything from the room so far goes in, and later changes go
   * straight into the scene: Excalidraw loads what this returns without yielding to the socket.
   * The board's images are fetched here; later changes fetch theirs in applyRemote.
   */
  const loadInitialElements = () => {
    const pending = pendingRemote.current;
    // Read once (nothing remounts the editor once the board has loaded); if ever read again, the
    // scene is kept rather than emptied.
    const elements = pending
      ? restoreElements([...pending.values()], null)
      : (apiRef.current?.getSceneElementsIncludingDeleted() ?? []);
    pendingRemote.current = null;
    loadMissingFiles(elements);
    return {elements, scrollToContent: true};
  };

  const applyRemote = (remote: RemoteExcalidrawElement[]) => {
    rememberElements(knownVersions.current, remote);
    const pending = pendingRemote.current;
    const current = apiRef.current;
    if (pending || !current) {
      // The editor hasn't loaded the board yet: kept for when it does.
      if (pending) mergeNewest(remote, pending);
      return;
    }
    const merged = reconcileElements(
      current.getSceneElementsIncludingDeleted(),
      remote,
      current.getAppState()
    );
    // Teammates' edits shouldn't land in this person's undo history.
    current.updateScene({elements: merged, captureUpdate: CaptureUpdateAction.NEVER});
    loadMissingFiles(remote);
  };

  function onServerMessage(message: WhiteboardReceivedMessage) {
    switch (message.type) {
      case "snapshot": {
        peers.current = message.peers;
        const elements = fromWire(message.elements);
        // The room has exactly this (on a reconnect too): anything newer here, changed while
        // offline or sent into a connection that was already dying, goes out again. What the room
        // has that's newer (a teammate's edit, or deletion) wins in the merge, so isn't resent.
        setRoomElements(knownVersions.current, elements);
        applyRemote(elements);
        setIsLoaded(true);
        scheduleFlush();
        return;
      }
      case "elements":
        applyRemote(fromWire(message.elements));
        return;
      case "peers":
        peers.current = message.peers;
        return;
      case "pointer": {
        const id = asSocketId(message.id);
        collaborators.current.set(id, {
          socketId: id,
          username: message.name,
          pointer: message.pointer,
          button: message.button,
          selectedElementIds: message.selectedElementIds,
        });
        apiRef.current?.updateScene({collaborators: new Map(collaborators.current)});
        return;
      }
      case "leave":
        collaborators.current.delete(asSocketId(message.id));
        apiRef.current?.updateScene({collaborators: new Map(collaborators.current)});
        return;
    }
  }

  /** Uploads newly pasted images (once each; ids are content hashes). */
  const uploadNewFiles = (elements: readonly Element[], files: BinaryFiles) => {
    for (const element of elements) {
      if (element.type !== "image" || !element.fileId || element.isDeleted) continue;
      const file = files[element.fileId];
      if (!file || uploadedFiles.current.has(file.id)) continue;
      uploadedFiles.current.add(file.id);
      pendingUploads.current.add(file.id);
      void (async () => {
        let status: number | null = null;
        try {
          const blob = await dataUrlToBlob(file.dataURL);
          status = (
            await fetch(`/api/whiteboard/${puzzleId}/files/${file.id}`, {
              method: "PUT",
              headers: {"Content-Type": file.mimeType},
              body: blob,
            })
          ).status;
        } catch {
          // Offline, or the request failed: tried again below.
        }
        // Its element goes out now, uploaded or not (teammates keep trying to fetch it).
        pendingUploads.current.delete(file.id);
        scheduleFlush();
        if (status !== null && status < 300) return;
        // Until it's uploaded, teammates see an empty frame where the image goes.
        if (status === 413 || status === 415) {
          toast.error(
            status === 413 ? m.cn_whiteboard_image_too_large() : m.cn_whiteboard_image_type(),
            {id: `whiteboard-upload-${file.id}`}
          );
          return;
        }
        // Tried again with the next change to the board.
        uploadedFiles.current.delete(file.id);
        toast.error(m.cn_whiteboard_image_share_error(), {id: `whiteboard-upload-${file.id}`});
      })();
    }
  };

  /** Sends every element changed since the room last heard of it, in as few messages as fit. */
  const flush = () => {
    flushTimer.current = null;
    const current = apiRef.current;
    // Nothing to send until the editor has loaded the board (it flushes when it changes).
    if (!current || pendingRemote.current) return;
    const changed = unsentElements(
      current.getSceneElementsIncludingDeleted(),
      knownVersions.current
    );
    if (changed.length === 0) return;
    uploadNewFiles(changed, current.getFiles());
    // Images still uploading wait for their upload (which flushes again when it's done).
    const ready = changed.filter(
      element => element.type !== "image" || !pendingUploads.current.has(element.fileId ?? "")
    );
    if (ready.length === 0) return;
    // Not acknowledged: if the connection dies before these reach the room, the next connect's
    // snapshot shows the room without them, and they're sent again (see setRoomElements).
    rememberElements(knownVersions.current, ready);
    let batch: Element[] = [];
    let chars = 0;
    for (const element of ready) {
      const size = JSON.stringify(element).length;
      if (
        batch.length > 0 &&
        (batch.length >= MAX_ELEMENTS_PER_MESSAGE || chars + size > MAX_MESSAGE_CHARS)
      ) {
        send({type: "elements", elements: toWire(batch)});
        batch = [];
        chars = 0;
      }
      batch.push(element);
      chars += size;
    }
    send({type: "elements", elements: toWire(batch)});
  };
  const scheduleFlush = () => {
    flushTimer.current ??= setTimeout(flush, ELEMENTS_FLUSH_MS);
  };
  useEffect(
    () => () => {
      if (flushTimer.current) clearTimeout(flushTimer.current);
      for (const timer of retryTimers.current) clearTimeout(timer);
    },
    []
  );

  // The socket keeps retrying on its own; if the first load is slow, say so (and offer a reload).
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    if (isLoaded) return undefined;
    const timer = setTimeout(() => setIsSlow(true), SLOW_LOAD_MS);
    return () => clearTimeout(timer);
  }, [isLoaded]);

  if (!isLoaded) {
    return (
      <div className="text-muted flex flex-1 flex-col items-center justify-center gap-3 text-sm">
        {isSlow ? (
          <>
            <p>{m.cn_whiteboard_slow()}</p>
            <Button size="sm" variant="secondary" onPress={() => window.location.reload()}>
              {m.cn_common_reload()}
            </Button>
          </>
        ) : (
          // One of the board's loading lines, picked at random.
          <LoadingLine />
        )}
      </div>
    );
  }

  return (
    // `[&_.default-sidebar-trigger]:hidden!` (important: Excalidraw's CSS is unlayered): no Library button, as its "browse libraries" opens
    // libraries.excalidraw.com.
    // `wow-whiteboard`: themes Excalidraw in the app's accent (see styles.css).
    <div className="wow-whiteboard relative flex-1 [&_.default-sidebar-trigger]:hidden!">
      <Excalidraw
        excalidrawAPI={editor => {
          apiRef.current = editor;
        }}
        initialData={loadInitialElements}
        theme={theme}
        langCode={EXCALIDRAW_LANG[getLocale()] ?? "en"}
        viewModeEnabled={isArchived}
        isCollaborating
        aiEnabled={false}
        UIOptions={{
          canvasActions: {
            // Nothing that saves to, loads from or shares via Excalidraw's own services.
            export: false,
            loadScene: false,
            saveToActiveFile: false,
            toggleTheme: null,
          },
          tools: {image: true},
        }}
        onChange={() => scheduleFlush()}
        onPointerUpdate={({pointer, button}) => {
          // Only worth sending when someone else is looking, and at most ~10 times a second.
          const now = Date.now();
          if (peers.current < 2 || now - lastPointerAt.current < POINTER_THROTTLE_MS) return;
          lastPointerAt.current = now;
          send({
            type: "pointer",
            pointer,
            button,
            selectedElementIds: apiRef.current?.getAppState().selectedElementIds,
          });
        }}>
        <MainMenu>
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.DefaultItems.Help />
        </MainMenu>
      </Excalidraw>
    </div>
  );
}
