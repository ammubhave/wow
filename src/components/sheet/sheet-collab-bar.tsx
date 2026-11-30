import {CheckIcon, CloudOffIcon, LoaderIcon, SquareFunctionIcon} from "lucide-react";
import {cn} from "tailwind-variants";

import {m} from "@/paraglide/messages";
import type {SheetPeer} from "@/server/do/sheet";

import {peerColor} from "./sheet-presence";

export type SyncStatus = "connecting" | "saving" | "saved" | "offline";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(word => word[0]!.toUpperCase())
    .join("") || "?";

const STATUS = {
  connecting: {icon: LoaderIcon, label: m.cn_sheet_status_connecting, spin: true},
  saving: {icon: LoaderIcon, label: m.cn_sheet_status_saving, spin: true},
  saved: {icon: CheckIcon, label: m.cn_sheet_status_saved, spin: false},
  offline: {icon: CloudOffIcon, label: m.cn_sheet_status_offline_long, spin: false},
} as const;

/**
 * Who else has the sheet open (click someone to jump to them and follow along; click again to
 * stop), and whether this person's edits have been saved. Sits in the empty right end of
 * Univer's ribbon.
 */
export function CollabBar({
  peers,
  following,
  onFollow,
  status,
  onOpenTools,
}: {
  peers: ReadonlyMap<string, SheetPeer>;
  following: string | null;
  onFollow: (peerId: string | null) => void;
  status: SyncStatus;
  onOpenTools: () => void;
}) {
  const {icon: Icon, label: statusLabel, spin} = STATUS[status];
  const label = statusLabel();
  const followed = following ? peers.get(following) : undefined;
  return (
    <div className="absolute top-1 right-2 z-20 flex h-6 items-center gap-2">
      <button
        type="button"
        onClick={onOpenTools}
        aria-label={m.cn_sheet_tools_heading()}
        data-tour="puzzle-tools"
        title={m.cn_sheet_tools_button_title()}
        className="text-foreground hover:bg-default flex h-6 items-center gap-1 rounded px-1.5 text-[11px] font-medium">
        <SquareFunctionIcon className="size-3.5" />
        {/* Icon only on phones, where the toolbar needs the room. */}
        <span className="hidden sm:inline">{m.cn_sheet_tools_heading()}</span>
      </button>
      {followed && (
        <button
          type="button"
          onClick={() => onFollow(null)}
          className="rounded-full px-2 text-[11px] leading-5 text-white"
          style={{background: peerColor(followed.userId)}}
          title={m.cn_sheet_stop_following()}>
          {m.cn_sheet_following({name: followed.name})}
        </button>
      )}
      <div className="flex -space-x-1">
        {[...peers.values()].map(peer => {
          const color = peerColor(peer.userId);
          const isFollowed = peer.id === following;
          return (
            <button
              key={peer.id}
              type="button"
              onClick={() => onFollow(isFollowed ? null : peer.id)}
              aria-label={
                isFollowed
                  ? m.cn_sheet_stop_following_name({name: peer.name})
                  : m.cn_sheet_follow_name({name: peer.name})
              }
              title={
                isFollowed
                  ? m.cn_sheet_stop_following_name({name: peer.name})
                  : m.cn_sheet_follow_name({name: peer.name})
              }
              aria-pressed={isFollowed}
              className="ring-surface flex size-6 items-center justify-center rounded-full text-[10px] font-semibold text-white ring-2"
              style={{
                background: color,
                outline: isFollowed ? `2px solid ${color}` : undefined,
                outlineOffset: 2,
              }}>
              {initials(peer.name)}
            </button>
          );
        })}
      </div>
      <output
        className={cn(
          "flex items-center gap-1 text-[11px]",
          // Only offline needs noticing: everything else is the quiet default.
          status === "offline" ? "text-warning font-medium" : "text-muted"
        )}
        aria-live="polite"
        title={label}>
        <Icon className={spin ? "size-3.5 animate-spin" : "size-3.5"} />
        <span className="hidden sm:inline">
          {status === "offline" ? m.cn_sheet_status_offline() : label}
        </span>
      </output>
    </div>
  );
}
