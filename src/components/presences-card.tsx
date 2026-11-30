import {HoverCard} from "@heroui-pro/react";
import {Avatar, Chip} from "@heroui/react";
import NumberFlow from "@number-flow/react";
import {useState} from "react";
import {cn} from "tailwind-variants";

import {usePresences} from "@/features/presences/presences";
import {startSide} from "@/lib/direction";
import {isOut} from "@/lib/my-status";
import {m} from "@/paraglide/messages";

import {UserHoverCard, userAvatarSrc, userInitials} from "./user-hover-card";

export function PresencesCard({id}: {id: string}) {
  const presences = usePresences(id);
  const [isOpen, setIsOpen] = useState(false);
  return (
    <HoverCard openDelay={500} open={isOpen} onOpenChange={setIsOpen}>
      {/* Hover, focus or a tap: touch screens have no hover. */}
      <HoverCard.Trigger
        tabIndex={0}
        aria-label={m.cn_presences_show_online_aria({count: presences.length})}
        onClick={() => setIsOpen(true)}>
        <Chip color="success" variant="soft" size="sm" className="cursor-default text-nowrap">
          <svg viewBox="0 0 6 6" aria-hidden="true" className="size-1.5 shrink-0 fill-current">
            <circle r={3} cx={3} cy={3} />
          </svg>
          {/* Rolls to the new count as people come and go. */}
          <Chip.Label>
            <NumberFlow value={presences.length} /> {m.cn_presences_online()}
          </Chip.Label>
        </Chip>
      </HoverCard.Trigger>
      <HoverCard.Content className="flex w-fit flex-col gap-1 text-sm font-normal">
        {presences.map(user => (
          <UserHoverCard key={user.id} user={user} side={startSide()}>
            <div className="inline-flex cursor-default items-center gap-x-1 text-xs">
              <Avatar size="sm" className="size-4 text-[8px]">
                <Avatar.Image src={userAvatarSrc(user)} alt="" />
                <Avatar.Fallback>{userInitials(user.name)}</Avatar.Fallback>
              </Avatar>
              <span className={cn(isOut(user.status) && "text-muted")}>{user.name}</span>
              {user.status && (
                <span
                  className="text-muted flex min-w-0 items-center gap-1"
                  title={user.status.text}>
                  <span>{user.status.emoji}</span>
                  {user.status.text && (
                    <span className="max-w-40 truncate">{user.status.text}</span>
                  )}
                </span>
              )}
            </div>
          </UserHoverCard>
        ))}
      </HoverCard.Content>
    </HoverCard>
  );
}
