import {CellSwitch} from "@heroui-pro/react";
import {Badge, Button, Popover, Spinner, Tabs} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useNavigate} from "@tanstack/react-router";
import {
  AtSignIcon,
  BellIcon,
  BellOffIcon,
  CheckCheckIcon,
  FolderLockIcon,
  MailIcon,
  MegaphoneIcon,
  PartyPopperIcon,
  SirenIcon,
  SettingsIcon,
  StarIcon,
} from "lucide-react";
import {useEffect, useEffectEvent, useState} from "react";
import {toast} from "sonner";
import {cn} from "tailwind-variants";
import {useLocalStorage} from "usehooks-ts";

import {RelativeTime} from "@/components/activity-log";
import {DecryptedText} from "@/components/decrypted-text";
import {IconButton} from "@/components/icon-button";
import {useCallSounds} from "@/features/voice/call-sounds";
import {useWorkspace} from "@/hooks/use-workspace";
import {track} from "@/lib/analytics";
import {useMountedAt} from "@/lib/arrivals";
import {authClient} from "@/lib/auth-client";
import {celebrate} from "@/lib/confetti";
import {endSide} from "@/lib/direction";
import {isDoNotDisturb, useDoNotDisturb} from "@/lib/do-not-disturb";
import {describe, driveFolderUrl} from "@/lib/notification-text";
import {orpc} from "@/lib/orpc";
import {useWebSocket} from "@/lib/use-websocket";
import {workspaceMutations, workspaceQueryOptions} from "@/lib/workspace-mutations";
import {m} from "@/paraglide/messages";
import type {
  PushKind,
  NotificationClientMessage,
  NotificationMessage,
  ReadState,
  WorkspaceNotification,
} from "@/server/notifications";

import {usePush, useInstallPrompt} from "./push";
import {useFaviconDot, useHiddenSince, useTitlePrefix} from "./tab-title";

// Not in every browser (older Safari): without it, a toast dismissed in one tab stays in the others.
const toastDismissBroadcastChannel =
  typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("sonner-dismiss") : null;
toastDismissBroadcastChannel?.addEventListener("message", event => toast.dismiss(event.data));

/** Per-person notification settings (this browser). */
type Prefs = {
  solves: boolean;
  announcements: boolean;
  mentions: boolean;
  emails: boolean;
  /** Puzzles you starred: a status change, a guess queued, a wrong or partial answer. */
  favorites: boolean;
  desktop: boolean;
};
const DEFAULT_PREFS: Prefs = {
  solves: true,
  announcements: true,
  mentions: true,
  emails: true,
  favorites: true,
  desktop: false,
};
/** Settings saved before a kind of notification existed get its default. */
const usePrefs = () => {
  const [saved, setPrefs] = useLocalStorage<Partial<Prefs>>("notificationPrefs", DEFAULT_PREFS);
  return [{...DEFAULT_PREFS, ...saved}, setPrefs] as const;
};

/** The kinds of notification this device wants pushed: the same choices as its pop-ups. */
const pushKinds = (prefs: Omit<Prefs, "desktop">): PushKind[] => [
  ...(prefs.solves ? (["solved"] as const) : []),
  ...(prefs.announcements ? (["announcement"] as const) : []),
  ...(prefs.mentions ? (["mention"] as const) : []),
  ...(prefs.emails ? (["email"] as const) : []),
  ...(prefs.favorites ? (["favorite"] as const) : []),
];

/**
 * Push to this device: the same notifications (as chosen above) even when WOW is closed, and on a
 * phone with WOW installed, like any app's. Where it can't yet, says what to do instead.
 */
function DevicePush({prefs}: {prefs: Prefs}) {
  const {solves, announcements, mentions, emails, favorites} = prefs;
  const kinds = pushKinds({solves, announcements, mentions, emails, favorites});
  const push = usePush(kinds);
  const install = useInstallPrompt();
  const [pending, setPending] = useState(false);
  const toggle = (on: boolean) => {
    setPending(true);
    (on ? push.enable() : push.disable())
      .then(() => track(on ? "push_enabled" : "push_disabled"))
      .catch((error: unknown) => {
        console.warn("Couldn't change push notifications", error);
        toast.error(on ? m.core_notif_push_on_failed() : m.core_notif_push_off_failed());
      })
      .finally(() => setPending(false));
  };
  return (
    <>
      {(push.status === "on" || push.status === "off") && (
        <CellSwitch isSelected={push.status === "on"} isDisabled={pending} onChange={toggle}>
          <CellSwitch.Trigger>
            <CellSwitch.Label>{m.core_notif_push_label()}</CellSwitch.Label>
            <CellSwitch.Control />
          </CellSwitch.Trigger>
        </CellSwitch>
      )}
      {push.status === "needsInstall" && (
        <p className="text-muted text-xs">
          <ParaglideMessage message={m.core_notif_push_needs_install} markup={{strong: Strong}} />
        </p>
      )}
      {push.status === "blocked" && (
        <p className="text-muted text-xs">{m.core_notif_push_blocked()}</p>
      )}
      {install && (
        <Button size="sm" variant="secondary" onPress={() => void install()}>
          {m.core_notif_install_app()}
        </Button>
      )}
    </>
  );
}

const Strong = ({children}: {children?: React.ReactNode}) => <strong>{children}</strong>;

const notificationsQueryKey = (workspaceSlug: string) => ["notifications", workspaceSlug] as const;
/** Your read state (per person, kept by the server; see ReadState). */
const readStateQueryKey = (workspaceSlug: string) =>
  ["notificationsReadState", workspaceSlug] as const;
/** Whether the room has notifications older than the oldest one here. */
const hasOlderQueryKey = (workspaceSlug: string) =>
  ["notificationsHasOlder", workspaceSlug] as const;
const NONE: WorkspaceNotification[] = [];
/** From the bottom of the list, how close (in pixels) before older notifications are loaded. */
const LOAD_OLDER_WITHIN_PX = 200;
const NOTHING_READ: ReadState = {seenAt: 0, readIds: []};

/** The workspace's notifications loaded so far, newest first (from the socket; never fetched). */
function useNotifications(workspaceSlug: string) {
  return (
    useQuery<WorkspaceNotification[]>({
      queryKey: notificationsQueryKey(workspaceSlug),
      queryFn: () => NONE,
      staleTime: Infinity,
      enabled: false,
    }).data ?? NONE
  );
}

/** Whether older notifications than those loaded can be asked for. */
function useHasOlder(workspaceSlug: string) {
  return (
    useQuery<boolean>({
      queryKey: hasOlderQueryKey(workspaceSlug),
      queryFn: () => false,
      staleTime: Infinity,
      enabled: false,
    }).data ?? false
  );
}

/**
 * Goes where a notification is about: its puzzle (for a mention, the puzzle's chat), the
 * blackboard for the team chat, the email in the Inbox, or the Drive folder to share.
 * Announcements go nowhere.
 */
function goTo(
  navigate: ReturnType<typeof useNavigate>,
  workspaceSlug: string,
  notification: WorkspaceNotification
) {
  if (notification.type === "announcement") return;
  if (notification.type === "email") {
    void navigate({
      to: "/$workspaceSlug/inbox",
      params: {workspaceSlug},
      search: {email: notification.emailId},
    });
    return;
  }
  if (notification.type === "driveShareFailed") {
    // The file blocking the share, when known: it's what the owner needs to move.
    window.open(
      notification.blockingFileId
        ? `https://drive.google.com/open?id=${encodeURIComponent(notification.blockingFileId)}`
        : driveFolderUrl(notification.folderId),
      "_blank",
      "noopener"
    );
    return;
  }
  if (notification.puzzleId === null) {
    void navigate({to: "/$workspaceSlug", params: {workspaceSlug}});
    return;
  }
  void navigate({
    to: "/$workspaceSlug/puzzles/$puzzleId",
    params: {workspaceSlug, puzzleId: notification.puzzleId},
    search: notification.type === "mention" ? {view: "chat"} : {},
  });
}

/** Receives the workspace's notifications: keeps them for the bell, and pops up new ones. */
export function NotificationsWebSocket({
  workspaceSlug,
  children,
}: {
  workspaceSlug: string;
  children: React.ReactNode;
}) {
  const queryClient = useQueryClient();
  const session = authClient.useSession().data;
  const me = session?.user.id;
  // The account-wide switch (in the user menu) silences pop-ups altogether.
  const popupsAllowed = session?.user.notificationsDisabled === false;
  const [prefs] = usePrefs();
  const navigate = useNavigate();
  const {mutate: setContributor} = useMutation(workspaceMutations.puzzles.setContributor());

  /**
   * Whether to ask you, as a puzzle gets solved, if you helped: you're on its page, or you've
   * spent a minute or more on it, and you haven't marked yourself already.
   */
  const mightHaveHelped = (puzzleId: string) => {
    if (!me) return false;
    const wire = queryClient.getQueryData(workspaceQueryOptions(workspaceSlug).queryKey);
    const puzzle = wire?.rounds.flatMap(r => r.puzzles).find(p => p.id === puzzleId);
    if (!puzzle || puzzle.contributorIds.includes(me)) return false;
    if (window.location.pathname.endsWith(`/puzzles/${puzzleId}`)) return true;
    const times = queryClient.getQueryData(orpc.puzzles.myTimes.queryKey({input: {workspaceSlug}}));
    return (times?.find(t => t.puzzleId === puzzleId)?.seconds ?? 0) >= 60;
  };

  /** The name of the round this solve completes (every puzzle in it solved now), if it does. */
  const finishesRound = (puzzleId: string) => {
    const wire = queryClient.getQueryData(workspaceQueryOptions(workspaceSlug).queryKey);
    const round = wire?.rounds.find(r => r.puzzles.some(p => p.id === puzzleId));
    if (!round || round.puzzles.length < 2) return null;
    const solved = round.puzzles.every(
      p => p.id === puzzleId || p.status === "solved" || p.status === "backsolved"
    );
    return solved ? round.name : null;
  };

  /**
   * The team's solve count, if this solve brings it to a milestone (10, 25, 50, then every 50) it
   * hasn't celebrated in this browser yet.
   */
  const reachesMilestone = (puzzleId: string) => {
    const wire = queryClient.getQueryData(workspaceQueryOptions(workspaceSlug).queryKey);
    if (!wire) return null;
    const solved = new Set(
      wire.rounds
        .flatMap(r => r.puzzles)
        .filter(p => p.status === "solved" || p.status === "backsolved")
        .map(p => p.id)
    );
    solved.add(puzzleId);
    const count = solved.size;
    if (!(count === 10 || count === 25 || (count >= 50 && count % 50 === 0))) return null;
    const key = `wow:milestone:${workspaceSlug}:${count}`;
    try {
      if (localStorage.getItem(key)) return null;
      localStorage.setItem(key, "1");
    } catch {
      // No storage (private window): celebrate anyway.
    }
    return count;
  };

  /**
   * Opening one from its pop-up (the toast's button, or the desktop notification) reads it, as
   * opening it from the bell does. The read state is looked up now, not when it popped up.
   */
  const markRead = (id: string) => {
    const key = readStateQueryKey(workspaceSlug);
    const {seenAt, readIds} = queryClient.getQueryData<ReadState>(key) ?? NOTHING_READ;
    if (readIds.includes(id)) return;
    queryClient.setQueryData<ReadState>(key, {seenAt, readIds: [...readIds, id]});
    sendJsonMessage({type: "read", ids: [id]} satisfies NotificationClientMessage);
  };

  const open = (notification: WorkspaceNotification) => {
    if (notification.type === "announcement") return;
    track("notification_clicked", {type: notification.type, from: "popup"});
    markRead(notification.id);
    goTo(navigate, workspaceSlug, notification);
  };

  const {sendJsonMessage} = useWebSocket(`/api/notification/${workspaceSlug}`, {
    // Shared with the bell; both send read updates on it.
    share: true,
    shouldReconnect: () => true,
    // Notices a dead connection (a laptop that slept) and reconnects (the room answers pings).
    keepAlive: true,
    filter: () => false,
    onMessage: async event => {
      let message: NotificationMessage;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      const key = notificationsQueryKey(workspaceSlug);
      const hasOlderKey = hasOlderQueryKey(workspaceSlug);
      if (message.type === "history") {
        // What's read first, so the history never counts as unread before it's known.
        if (message.readState) {
          const {seenAt, readIds} = message.readState;
          queryClient.setQueryData<ReadState>(readStateQueryKey(workspaceSlug), {seenAt, readIds});
        }
        // On reconnecting: older pages already loaded stay, if the new history reaches them.
        const loaded = queryClient.getQueryData<WorkspaceNotification[]>(key) ?? [];
        const oldest = message.notifications.at(-1);
        const joins = oldest !== undefined && loaded.some(n => n.id === oldest.id);
        queryClient.setQueryData(
          key,
          joins
            ? [...message.notifications, ...loaded.filter(n => n.id < oldest.id)]
            : message.notifications
        );
        if (!joins) queryClient.setQueryData(hasOlderKey, message.hasMore);
        return;
      }
      if (message.type === "older") {
        queryClient.setQueryData<WorkspaceNotification[]>(key, current => {
          const ids = new Set((current ?? []).map(n => n.id));
          return [...(current ?? []), ...message.notifications.filter(n => !ids.has(n.id))];
        });
        queryClient.setQueryData(hasOlderKey, message.hasMore);
        return;
      }
      if (message.type === "readState") {
        const {seenAt, readIds} = message;
        queryClient.setQueryData<ReadState>(readStateQueryKey(workspaceSlug), {seenAt, readIds});
        return;
      }
      queryClient.setQueryData<WorkspaceNotification[]>(key, current => [
        message,
        ...(current ?? []).filter(n => n.id !== message.id),
      ]);
      // The Inbox, if it's open or cached, shows the new email.
      if (message.type === "email") {
        void queryClient.invalidateQueries({queryKey: orpc.workspaces.emails.key()});
      }
      // Do not disturb (account menu, this browser): it's listed in the bell, nothing more.
      if (!popupsAllowed || isDoNotDisturb()) return;
      // A Drive sharing problem needs an owner to act, so it always pops up.
      const wanted =
        message.type === "solved"
          ? prefs.solves
          : message.type === "announcement" || message.type === "swarm"
            ? prefs.announcements
            : message.type === "mention"
              ? prefs.mentions
              : message.type === "email"
                ? prefs.emails
                : message.type === "favorite"
                  ? prefs.favorites
                  : true;
      if (!wanted) return;
      const {title, body} = describe(message);

      // A desktop notification when the tab isn't in view (if you've turned them on).
      if (prefs.desktop && document.hidden && "Notification" in window) {
        if (Notification.permission === "granted") {
          // Some browsers (Chrome on Android) only show notifications from a service worker, and
          // refuse to make one here: then there's just the toast.
          try {
            const desktop = new Notification(title, {body, tag: message.id});
            desktop.addEventListener("click", () => {
              window.focus();
              open(message);
            });
          } catch {
            // Fall through to the in-page toast.
          }
        }
      }
      if (message.type === "solved") {
        const {puzzleId} = message;
        const finishedRound = finishesRound(puzzleId);
        const milestone = reachesMilestone(puzzleId);
        // The toast must still show if the (lazily loaded) confetti fails.
        // In the team's colors, with its emoji (Settings › Look).
        const look = queryClient.getQueryData(workspaceQueryOptions(workspaceSlug).queryKey)?.theme;
        await celebrate(
          message.isMeta ? "meta" : finishedRound || milestone ? "round" : "puzzle",
          look
        ).catch(() => {});
        // The answer decrypts into place, as it does on the board.
        const answer = body && (
          <DecryptedText
            text={body}
            speed={35}
            className="font-mono"
            encryptedClassName="text-accent"
          />
        );
        toast.success(title, {
          description: finishedRound ? (
            <>
              {answer}
              {answer && ". "}
              {m.core_notif_round_complete({round: finishedRound})}
            </>
          ) : (
            answer || undefined
          ),
          action:
            me && mightHaveHelped(puzzleId)
              ? {
                  label: m.core_notif_i_helped(),
                  onClick: () =>
                    setContributor({workspaceSlug, puzzleId, userId: me, contributed: true}),
                }
              : undefined,
        });
        if (milestone) {
          toast(m.core_notif_milestone_title({milestone}), {
            description: m.core_notif_milestone_body({milestone}),
          });
        }
      } else if (message.type === "swarm") {
        // Everyone's asked to help: it stays until it's dismissed, and goes to the puzzle.
        toast(title, {
          description: body,
          icon: <SirenIcon className="text-warning size-4" />,
          duration: Infinity,
          action: {label: m.core_notif_open(), onClick: () => open(message)},
          onDismiss: t => {
            // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel.postMessage takes no targetOrigin (same-origin only).
            toastDismissBroadcastChannel?.postMessage(t.id);
          },
        });
      } else if (message.type === "announcement") {
        toast.info(title, {
          description: body,
          duration: Infinity,
          onDismiss: t => {
            // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel.postMessage takes no targetOrigin (same-origin only).
            toastDismissBroadcastChannel?.postMessage(t.id);
          },
        });
      } else if (message.type === "email") {
        // Like an announcement: it stays until it's dismissed.
        toast.info(title, {
          description: body,
          icon: <MailIcon className="size-4" />,
          duration: Infinity,
          action: {label: m.core_notif_open(), onClick: () => open(message)},
          onDismiss: t => {
            // oxlint-disable-next-line unicorn/require-post-message-target-origin -- BroadcastChannel.postMessage takes no targetOrigin (same-origin only).
            toastDismissBroadcastChannel?.postMessage(t.id);
          },
        });
      } else if (message.type === "driveShareFailed") {
        toast.warning(title, {
          description: body,
          duration: Infinity,
          action: {
            label: message.blockingFileId ? m.core_notif_open_file() : m.core_notif_open_folder(),
            onClick: () => open(message),
          },
        });
      } else if (message.type === "favorite") {
        toast(title, {
          description: body,
          icon: <StarIcon className="text-warning size-4" />,
          action: {label: m.core_notif_open(), onClick: () => open(message)},
        });
      } else {
        toast(title, {
          description: body,
          icon: <AtSignIcon className="size-4" />,
          action: {label: m.core_notif_open(), onClick: () => open(message)},
        });
      }
    },
  });
  return children;
}

const ICONS = {
  solved: <PartyPopperIcon className="text-success size-4" />,
  announcement: <MegaphoneIcon className="text-accent size-4" />,
  swarm: <SirenIcon className="text-warning size-4" />,
  mention: <AtSignIcon className="text-warning size-4" />,
  email: <MailIcon className="text-accent size-4" />,
  driveShareFailed: <FolderLockIcon className="text-danger size-4" />,
  favorite: <StarIcon className="text-warning size-4" />,
};

/** Opens the bell from elsewhere (e.g. the "while you were away" summary). */
export const OPEN_BELL_EVENT = "wow:open-notifications";

/**
 * The header's bell: announcements, solves and your mentions, newest first. It lists what's unread
 * unless you ask for everything; opening one marks it read, and "Mark all as read" clears the lot.
 * Read state is per person (kept by the server), so it follows you across browsers and devices.
 * Also holds your notification settings.
 */
export function NotificationBell({workspaceSlug}: {workspaceSlug: string}) {
  const me = authClient.useSession().data?.user.id;
  const notifications = useNotifications(workspaceSlug);
  const hasOlder = useHasOlder(workspaceSlug);
  const queryClient = useQueryClient();
  const {seenAt, readIds} =
    useQuery<ReadState>({
      queryKey: readStateQueryKey(workspaceSlug),
      queryFn: () => NOTHING_READ,
      staleTime: Infinity,
      enabled: false,
    }).data ?? NOTHING_READ;
  // Older notifications asked for, before this one (see `loadOlder`).
  const [requestedBefore, setRequestedBefore] = useState<string | null>(null);
  // The notifications socket (shared with NotificationsWebSocket), to send read updates.
  const {sendJsonMessage} = useWebSocket(`/api/notification/${workspaceSlug}`, {
    share: true,
    shouldReconnect: () => true,
    keepAlive: true,
    filter: () => false,
    // A request for older ones made before a reconnect is never answered: forget it, so the list
    // can ask again (and doesn't spin forever).
    onOpen: () => setRequestedBefore(null),
    onMessage: event => {
      try {
        const message: unknown = JSON.parse(String(event.data));
        if (typeof message === "object" && message !== null && "type" in message) {
          if (message.type === "history") setRequestedBefore(null);
        }
      } catch {
        // Not JSON: NotificationsWebSocket ignores it too.
      }
    },
  });
  const sendRead = (message: NotificationClientMessage) => sendJsonMessage(message);
  /** Updates the read state right away; the server confirms (and syncs your other devices). */
  const setReadState = (next: ReadState) =>
    queryClient.setQueryData<ReadState>(readStateQueryKey(workspaceSlug), next);
  const [showAll, setShowAll] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [tab, setTab] = useState<"all" | "mentions">("all");
  const [showSettings, setShowSettings] = useState(false);
  const [prefs, setPrefs] = usePrefs();
  const [callSounds, setCallSounds] = useCallSounds();
  const navigate = useNavigate();
  // Your own solve is news to the team, not to you: it's listed, but never unread.
  const isUnread = (n: WorkspaceNotification) =>
    n.timestamp > seenAt && !readIds.includes(n.id) && !(n.type === "solved" && n.by?.id === me);
  const unread = notifications.filter(isUnread).length;
  // The bell rings when something new arrives while you're here (not for what loads with the
  // page): a little wiggle, a bigger one for an announcement. Keyed by the notification, so the
  // next one rings again.
  const openedAt = useMountedAt();
  const newestUnread = notifications.find(isUnread);
  const [doNotDisturb] = useDoNotDisturb();
  // Switching Do not disturb (here or in another tab): the bell swings, then folds into the
  // crossed-out bell; switching it off, the bell pops back. Not on load.
  const [dndShown, setDndShown] = useState(doNotDisturb);
  const [dndToggles, setDndToggles] = useState(0);
  if (dndShown !== doNotDisturb) {
    setDndShown(doNotDisturb);
    setDndToggles(count => count + 1);
  }
  const ring =
    !doNotDisturb && newestUnread && newestUnread.timestamp > openedAt ? newestUnread : undefined;
  // The tab's title counts what's unread, and while you're in another tab, names the latest solve
  // (others', as in the count), so a glance at the tab strip shows what happened.
  const hiddenSince = useHiddenSince();
  const solvedAway =
    hiddenSince === null
      ? undefined
      : notifications.find(
          n => n.type === "solved" && n.timestamp > hiddenSince && n.by?.id !== me
        );
  useFaviconDot(unread > 0);
  useTitlePrefix(
    (unread > 0 ? `(${unread > 99 ? "99+" : unread}) ` : "") +
      (solvedAway?.type === "solved"
        ? m.core_notif_title_solved_prefix({name: solvedAway.puzzleName})
        : "")
  );
  const ofTab =
    tab === "mentions" ? notifications.filter(n => n.type === "mention") : notifications;
  // An announcement opened to read in full: it stays listed (as read) while it's open.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const shown = showAll ? ofTab : ofTab.filter(n => isUnread(n) || n.id === expandedId);
  // Older pages, while showing everything: the unread list is the recent ones.
  const oldestId = notifications.at(-1)?.id;
  const loadingOlder = showAll && hasOlder && requestedBefore === oldestId;
  const loadOlder = () => {
    if (!showAll || !hasOlder || !oldestId || requestedBefore === oldestId) return;
    setRequestedBefore(oldestId);
    sendJsonMessage({type: "older", before: oldestId} satisfies NotificationClientMessage);
  };
  /**
   * The row at the end of the list loads the next page when it comes near view. It's a new row
   * for each page (keyed by the oldest loaded), so one still in view after a page arrives (few
   * mentions among the new ones) asks again, until the list fills or there's nothing older.
   */
  const watchEnd = (row: HTMLLIElement | null) => {
    if (!row) return undefined;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) loadOlder();
      },
      {root: row.parentElement, rootMargin: `${LOAD_OLDER_WITHIN_PX}px`}
    );
    observer.observe(row);
    return () => observer.disconnect();
  };
  const markRead = (id: string) => {
    if (readIds.includes(id)) return;
    setReadState({seenAt, readIds: [...readIds, id]});
    sendRead({type: "read", ids: [id]});
  };
  const markAllRead = () => {
    track("notifications_marked_all_read");
    const newest = notifications[0];
    if (!newest) return;
    setReadState({seenAt: Math.max(seenAt, newest.timestamp), readIds: []});
    // Up to the newest one shown here: sent late (from offline), it mustn't also mark ones that
    // arrived meanwhile, which you haven't seen.
    sendRead({type: "readAll", upTo: newest.id});
  };

  useEffect(() => {
    const onOpen = () => setIsOpen(true);
    window.addEventListener(OPEN_BELL_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_BELL_EVENT, onOpen);
  }, []);

  const onOpenChange = (open: boolean) => {
    setIsOpen(open);
    // Back to the unread list next time.
    if (!open) setShowAll(false);
  };

  const enableDesktop = async (on: boolean) => {
    if (on && "Notification" in window && Notification.permission !== "granted") {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        toast.error(m.core_notif_desktop_blocked());
        return;
      }
    }
    setPrefs(current => ({...current, desktop: on}));
  };

  return (
    <Popover isOpen={isOpen} onOpenChange={onOpenChange}>
      <Badge.Anchor>
        <IconButton
          size="sm"
          variant="ghost"
          label={
            unread > 0
              ? doNotDisturb
                ? m.core_notif_bell_label_unread_dnd({unread})
                : m.core_notif_bell_label_unread({unread})
              : doNotDisturb
                ? m.core_notif_bell_label_dnd()
                : m.core_notif_bell_label()
          }>
          <span
            key={ring?.id}
            className={cn(
              "inline-flex origin-top",
              ring &&
                (ring.type === "announcement" ? "animate-bell-ring-strong" : "animate-bell-ring")
            )}>
            {dndToggles === 0 ? (
              doNotDisturb ? (
                <BellOffIcon />
              ) : (
                <BellIcon />
              )
            ) : doNotDisturb ? (
              <span key={dndToggles} className="relative inline-flex">
                <BellIcon className="animate-bell-fold-out origin-top" />
                <BellOffIcon className="animate-bell-fold-in absolute inset-0" />
              </span>
            ) : (
              <BellIcon key={dndToggles} className="animate-reaction-pop" />
            )}
          </span>
        </IconButton>
        {unread > 0 && (
          <Badge
            key={ring?.id}
            color="danger"
            size="sm"
            placement={`top-${endSide()}`}
            className={cn(ring && "animate-reaction-pop")}>
            {unread > 99 ? "99+" : unread}
          </Badge>
        )}
      </Badge.Anchor>
      <Popover.Content placement="bottom end" className="w-[min(24rem,calc(100vw-2rem))]">
        <Popover.Dialog
          aria-label={m.core_notif_notifications()}
          className="flex max-h-[70vh] flex-col p-0">
          <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
            <Tabs
              selectedKey={tab}
              onSelectionChange={key => setTab(key === "mentions" ? "mentions" : "all")}>
              <Tabs.ListContainer>
                <Tabs.List aria-label={m.core_notif_tabs_label()}>
                  <Tabs.Tab id="all" className="h-7 px-3 text-xs">
                    {m.core_notif_tab_all()}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="mentions" className="h-7 px-3 text-xs">
                    {m.core_notif_tab_mentions()}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>
            </Tabs>
            <IconButton
              size="sm"
              variant={showSettings ? "secondary" : "ghost"}
              label={m.core_notif_settings()}
              aria-pressed={showSettings}
              onPress={() => setShowSettings(s => !s)}>
              <SettingsIcon />
            </IconButton>
          </div>
          {showSettings && (
            <div className="border-separator flex flex-col gap-1.5 border-y px-3 py-3">
              <p className="text-muted text-xs">{m.core_notif_pop_up_when()}</p>
              {(
                [
                  ["solves", m.core_notif_pref_solves()],
                  ["announcements", m.core_notif_pref_announcements()],
                  ["mentions", m.core_notif_pref_mentions()],
                  ["emails", m.core_notif_pref_emails()],
                  ["favorites", m.core_notif_pref_favorites()],
                ] as const
              ).map(([key, label]) => (
                <CellSwitch
                  key={key}
                  isSelected={prefs[key]}
                  onChange={on => setPrefs(current => ({...current, [key]: on}))}>
                  <CellSwitch.Trigger>
                    <CellSwitch.Label>{label}</CellSwitch.Label>
                    <CellSwitch.Control />
                  </CellSwitch.Trigger>
                </CellSwitch>
              ))}
              <CellSwitch isSelected={prefs.desktop} onChange={on => void enableDesktop(on)}>
                <CellSwitch.Trigger>
                  <CellSwitch.Label>{m.core_notif_pref_desktop()}</CellSwitch.Label>
                  <CellSwitch.Control />
                </CellSwitch.Trigger>
              </CellSwitch>
              <DevicePush prefs={prefs} />
              <CellSwitch isSelected={callSounds} onChange={setCallSounds}>
                <CellSwitch.Trigger>
                  <CellSwitch.Label>{m.core_notif_pref_call_sounds()}</CellSwitch.Label>
                  <CellSwitch.Control />
                </CellSwitch.Trigger>
              </CellSwitch>
            </div>
          )}
          <ul
            className="min-h-0 flex-1 overflow-y-auto py-1"
            aria-label={m.core_notif_notifications()}>
            {shown.length === 0 && (
              <li className="text-muted px-3 py-8 text-center text-sm">
                {!showAll && ofTab.length > 0
                  ? m.core_notif_empty_unread()
                  : tab === "mentions"
                    ? m.core_notif_empty_mentions()
                    : m.core_notif_empty()}
              </li>
            )}
            {shown.map(notification => {
              const {title, body} = describe(notification);
              const unreadNow = isUnread(notification);
              return (
                <li key={notification.id}>
                  <button
                    type="button"
                    aria-expanded={
                      notification.type === "announcement"
                        ? expandedId === notification.id
                        : undefined
                    }
                    onClick={() => {
                      if (unreadNow) markRead(notification.id);
                      track("notification_clicked", {type: notification.type, from: "bell"});
                      // An announcement has nowhere to go: it opens here, to read in full.
                      if (notification.type === "announcement") {
                        setExpandedId(id => (id === notification.id ? null : notification.id));
                        return;
                      }
                      onOpenChange(false);
                      goTo(navigate, workspaceSlug, notification);
                    }}
                    className={cn(
                      "hover:bg-surface-secondary flex w-full cursor-pointer items-start gap-3 px-3 py-2 text-start",
                      !unreadNow && "opacity-60"
                    )}>
                    <span className="mt-0.5 shrink-0">{ICONS[notification.type]}</span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-sm font-medium">{title}</span>
                      {body && (
                        <span
                          className={cn(
                            "text-muted text-xs wrap-anywhere",
                            expandedId === notification.id ? "whitespace-pre-wrap" : "line-clamp-2"
                          )}>
                          {body}
                        </span>
                      )}
                      <span className="text-muted text-xs">
                        <RelativeTime date={notification.timestamp} />
                      </span>
                    </span>
                    {unreadNow && (
                      <span
                        className="bg-accent mt-1.5 size-2 shrink-0 rounded-full"
                        aria-label={m.core_notif_unread()}
                      />
                    )}
                  </button>
                </li>
              );
            })}
            {showAll && hasOlder && (
              <li
                key={oldestId}
                ref={watchEnd}
                className="text-muted flex min-h-px items-center justify-center gap-2 text-xs">
                {loadingOlder && (
                  <span className="flex items-center gap-2 py-3">
                    <Spinner size="sm" aria-label={m.core_notif_loading_earlier_label()} />
                    {m.core_notif_loading_earlier()}
                  </span>
                )}
              </li>
            )}
          </ul>
          <div className="border-separator flex items-center justify-between gap-2 border-t px-2 py-1.5">
            <Button size="sm" variant="ghost" onPress={() => setShowAll(all => !all)}>
              {showAll ? m.core_notif_show_unread_only() : m.core_notif_show_all()}
            </Button>
            <Button size="sm" variant="ghost" isDisabled={unread === 0} onPress={markAllRead}>
              <CheckCheckIcon />
              {m.core_notif_mark_all_read()}
            </Button>
          </div>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

const AWAY_KEY = (workspaceSlug: string) => `lastActive:${workspaceSlug}`;
/** Away at least this long before getting a "while you were away" summary. */
const AWAY_MS = 30 * 60 * 1000;

/**
 * "While you were away": back after half an hour or more, a quick summary of what happened (from
 * the bell's notifications and the activity log), with a way into the bell.
 */
export function AwaySummary({workspaceSlug}: {workspaceSlug: string}) {
  const notifications = useNotifications(workspaceSlug);
  const workspace = useWorkspace();
  // The notifications and activity as they are when it runs (it waits for the history to arrive).
  const summarize = useEffectEvent((since: number) => {
    const recent = notifications.filter(n => n.timestamp > since);
    const solves = recent.filter(n => n.type === "solved").length;
    const announcements = recent.filter(n => n.type === "announcement").length;
    const mentions = recent.filter(n => n.type === "mention").length;
    const emails = recent.filter(n => n.type === "email").length;
    const starred = recent.filter(n => n.type === "favorite").length;
    const rounds = workspace.activityLogEntries.filter(
      entry =>
        entry.round_activity_log_entry?.subType === "create" &&
        new Date(entry.activity_log_entry.createdAt).getTime() > since
    ).length;
    const parts = [
      solves && m.core_notif_away_solves({count: solves}),
      rounds && m.core_notif_away_rounds({count: rounds}),
      announcements && m.core_notif_away_announcements({count: announcements}),
      emails && m.core_notif_away_emails({count: emails}),
      starred && m.core_notif_away_starred({count: starred}),
      mentions && m.core_notif_away_mentions({count: mentions}),
    ].filter(Boolean);
    if (parts.length === 0) return;
    toast(m.core_notif_away_title(), {
      description: parts.join(" · "),
      duration: 15_000,
      action: {
        label: m.core_notif_show(),
        onClick: () => window.dispatchEvent(new Event(OPEN_BELL_EVENT)),
      },
    });
  });

  useEffect(() => {
    const read = () => {
      try {
        return Number(localStorage.getItem(AWAY_KEY(workspaceSlug)) ?? 0);
      } catch {
        // Storage unavailable (blocked site data): as if never away, so no summary.
        return 0;
      }
    };
    const touch = () => {
      try {
        localStorage.setItem(AWAY_KEY(workspaceSlug), String(Date.now()));
      } catch {
        // Storage unavailable (private mode): no summaries, nothing else breaks.
      }
    };
    const check = () => {
      if (document.hidden) {
        touch();
        return;
      }
      const last = read();
      // Give the socket a moment to deliver the history first.
      if (last > 0 && Date.now() - last > AWAY_MS) setTimeout(() => summarize(last), 2500);
      // Marks you active now, so this summary isn't shown again.
      touch();
    };
    check();
    const timer = setInterval(() => {
      if (!document.hidden) touch();
    }, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [workspaceSlug]);

  return null;
}
