import {HoverCard} from "@heroui-pro/react";
import {Avatar, AvatarGroup, Chip} from "@heroui/react";
import {Link} from "@tanstack/react-router";
import {sha256} from "js-sha256";
import {ArrowRightIcon} from "lucide-react";
import {useEffect, useState} from "react";
import {cn} from "tailwind-variants";

import {AwardBadges, AwardsSummary} from "@/features/awards/awards-provider";
import {useStatusOf, useWhereIs} from "@/features/presences/presences";
import {useOptionalWorkspace} from "@/hooks/use-workspace";
import {isOut} from "@/lib/my-status";
import type {PresenceStatus} from "@/lib/presence-status";
import {m} from "@/paraglide/messages";

type User = {id?: string; name: string; email: string | null; image: string | null};

export function gravatarUrl(email: string, opts?: {size?: number; d?: string}) {
  const size = opts?.size ?? 96;
  const d = opts?.d ?? "identicon";
  // Gravatar accepts SHA-256 hashes of the trimmed, lowercased email.
  const hash = sha256(email.trim().toLowerCase());
  return `https://www.gravatar.com/avatar/${hash}?s=${size}&d=${encodeURIComponent(d)}`;
}

/** The user's own picture, else their Gravatar (an identicon when they have none). */
export function userAvatarSrc(user: {email?: string | null; image?: string | null}) {
  return (
    user.image ?? (user.email ? gravatarUrl(user.email, {size: 96, d: "identicon"}) : undefined)
  );
}

/** Up to two initials, for an avatar's fallback. */
export function userInitials(name: string) {
  return name
    .trim()
    .split(" ")
    .map(n => n[0]?.toUpperCase())
    .join("")
    .slice(0, 2);
}

export function UserHoverCard({
  side,
  children,
  user,
}: {
  side?: "top" | "right" | "bottom" | "left";
  children: React.ReactElement;
  user: User;
}) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <HoverCard openDelay={200} open={isOpen} onOpenChange={setIsOpen}>
      {/* A tap opens it too: touch screens have no hover. */}
      <HoverCard.Trigger onClick={() => setIsOpen(true)}>{children}</HoverCard.Trigger>
      <HoverCard.Content
        className="flex w-fit max-w-72 flex-col gap-2"
        placement={side ?? "bottom"}>
        <div className="flex items-center gap-2">
          <Avatar>
            <Avatar.Image src={userAvatarSrc(user)} />
            <Avatar.Fallback>{userInitials(user.name)}</Avatar.Fallback>
          </Avatar>
          <div className="text-foreground flex items-center gap-1.5 font-medium">
            {user.name}
            <AwardBadges userId={user.id} plain />
          </div>
        </div>
        {/* Away, on a break or sleeping (their Status, in the account menu). */}
        <TheirStatus userId={user.id} />
        {/* The puzzles they have open right now, to join them. */}
        <WhereTheyAre userId={user.id} />
        {/* The awards they lead (from the Leaderboard), and the ones they're close to. */}
        <AwardsSummary userId={user.id} />
      </HoverCard.Content>
    </HoverCard>
  );
}

/** In a hover card: their status (emoji and message), if they set one. */
function TheirStatus({userId}: {userId: string | undefined}) {
  const status = useStatusOf(userId);
  if (!status) return null;
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs">
      <span className="text-base leading-none">{status.emoji}</span>
      <span className="text-muted truncate">{status.text}</span>
      {status.away && <span className="text-muted shrink-0">{m.cn_user_card_away()}</span>}
    </span>
  );
}

/** Most puzzles a hover card lists for one person (several tabs). */
const MAX_PLACES = 3;

/** In a hover card: the puzzles this person has open now, as links. Nothing outside a workspace. */
function WhereTheyAre({userId}: {userId: string | undefined}) {
  const workspace = useOptionalWorkspace();
  const where = useWhereIs(userId);
  if (!workspace || !where) return null;
  const puzzles = workspace.rounds.flatMap(round => round.puzzles);
  const open = where
    .split(" ")
    .flatMap(id => puzzles.filter(p => p.id === id))
    .slice(0, MAX_PLACES);
  if (open.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-col gap-1 text-xs">
      <span className="text-muted">{m.cn_user_card_working_on()}</span>
      {open.map(puzzle => (
        <Link
          key={puzzle.id}
          to="/$workspaceSlug/puzzles/$puzzleId"
          params={{workspaceSlug: workspace.slug, puzzleId: puzzle.id}}
          className="text-foreground hover:text-accent flex min-w-0 items-center gap-1.5 font-medium">
          <span className="bg-success size-1.5 shrink-0 rounded-full" aria-hidden />
          <span dir="auto" className="truncate">
            {puzzle.name}
          </span>
          <ArrowRightIcon className="size-3 shrink-0 rtl:-scale-x-100" aria-hidden />
        </Link>
      ))}
    </div>
  );
}

/** A small chip (avatar and name) for someone working on a puzzle, with their hover card. */
export function UserPresenceChip({user}: {user: User}) {
  return (
    <UserHoverCard user={user}>
      <Chip color="success" variant="soft" size="sm" className="cursor-default gap-1 ps-0.5">
        <Avatar size="sm" className="size-4 text-[8px]">
          <Avatar.Image src={userAvatarSrc(user)} alt="" />
          <Avatar.Fallback>{userInitials(user.name)}</Avatar.Fallback>
        </Avatar>
        <Chip.Label>{user.name}</Chip.Label>
        <AwardBadges userId={user.id} plain />
      </Chip>
    </UserHoverCard>
  );
}

/** Who's working on something, as overlapping avatars (names on hover); compact for table cells. */
const AVATAR_ENTER =
  "animate-in fade-in zoom-in-50 slide-in-from-end-1 duration-300 ease-out motion-reduce:animate-none";
const AVATAR_LEAVE =
  "animate-out fade-out zoom-out-50 fill-mode-forwards duration-200 ease-in motion-reduce:hidden";
const LEAVE_MS = 200;

/**
 * For avatars that come and go live: who was there when the view opened (no entrance for them),
 * and who just left, kept a moment longer so they can animate out.
 */
function useComingAndGoing<T extends {id: string}>(users: readonly T[]) {
  const key = users.map(user => user.id).join(" ");
  const [initialIds] = useState(() => new Set(users.map(user => user.id)));
  const [previous, setPrevious] = useState({key, users});
  const [leaving, setLeaving] = useState<T[]>([]);
  // Compared by ids: the list is often a new array with the same people.
  if (key !== previous.key) {
    const ids = new Set(users.map(user => user.id));
    const gone = previous.users.filter(user => !ids.has(user.id));
    setPrevious({key, users});
    setLeaving(current => [
      ...current.filter(user => !ids.has(user.id) && !gone.some(g => g.id === user.id)),
      ...gone,
    ]);
  }
  useEffect(() => {
    if (leaving.length === 0) return undefined;
    const timeout = setTimeout(() => setLeaving([]), LEAVE_MS);
    return () => clearTimeout(timeout);
  }, [leaving]);
  return {initialIds, leaving};
}

/** Avatars of who's here; teammates arriving pop in, and those leaving shrink away. */
export function UserPresenceAvatars({
  users,
  max = 4,
}: {
  users: readonly (User & {id: string; status?: PresenceStatus})[];
  max?: number;
}) {
  const {initialIds, leaving} = useComingAndGoing(users);
  if (users.length === 0 && leaving.length === 0) return null;
  const avatar = (user: User & {id: string; status?: PresenceStatus}, className?: string) => (
    <UserHoverCard key={user.id} user={user}>
      <Avatar
        size="sm"
        // Away or asleep (their Status): dimmed, so the people actually on it stand out.
        className={cn(
          "size-6 cursor-default text-[10px]",
          isOut(user.status) && "opacity-45",
          className
        )}>
        <Avatar.Image src={userAvatarSrc(user)} alt={user.name} />
        <Avatar.Fallback>{userInitials(user.name)}</Avatar.Fallback>
      </Avatar>
    </UserHoverCard>
  );
  return (
    <AvatarGroup size="sm" max={max} aria-label={users.map(user => user.name).join(", ")}>
      {users.map(user => avatar(user, initialIds.has(user.id) ? undefined : AVATAR_ENTER))}
      {leaving.map(user => avatar(user, AVATAR_LEAVE))}
    </AvatarGroup>
  );
}
