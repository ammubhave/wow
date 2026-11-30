import {ChatMessage, EmojiReactionButton} from "@heroui-pro/react";
import {Button, Popover, Spinner} from "@heroui/react";
import NumberFlow from "@number-flow/react";
import {useParams} from "@tanstack/react-router";
import {EmojiPicker, type EmojiPickerListComponents} from "frimousse";
import {SmilePlusIcon} from "lucide-react";
import {useState} from "react";
import {cn} from "tailwind-variants";

import {IconButton} from "@/components/icon-button";
import {customEmojiUrl} from "@/components/settings/workspace-look-cards";
import {useWorkspace} from "@/hooks/use-workspace";
import {m} from "@/paraglide/messages";

/**
 * Chat reactions: any emoji, or one of the team's own (":name:"). Messages from before reactions
 * were open-ended stored a few names ("like", "love", …); those still show as their emoji.
 */
const LEGACY: Record<string, string> = {
  like: "👍",
  love: "❤️",
  laugh: "😂",
  question: "❓",
  angry: "😠",
};
const QUICK = ["👍", "❤️", "😂", "🎉", "🤔", "👀", "🔥", "😭"];

const customName = (reaction: string) => /^:([a-z0-9_-]+):$/.exec(reaction)?.[1];

/** A reaction as it looks: an emoji, or a team emoji's image. */
function Glyph({reaction, className}: {reaction: string; className?: string}) {
  const {workspaceSlug} = useParams({from: "/_workspace/$workspaceSlug"});
  const {theme} = useWorkspace();
  const name = customName(reaction);
  if (name) {
    const custom = theme.customEmoji?.find(e => e.name === name);
    if (!custom) return <span className={className}>❔</span>;
    return (
      <img
        src={customEmojiUrl(workspaceSlug, custom.fileId)}
        alt={`:${name}:`}
        className={className ?? "inline-block size-[1.1em] align-[-0.15em]"}
      />
    );
  }
  return <span className={className}>{LEGACY[reaction] ?? reaction}</span>;
}

/** A small celebratory pop of the emoji when you react. */
function Burst({reaction}: {reaction: string}) {
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0">
      {[-14, -5, 5, 14].map((dx, i) => (
        <span
          key={dx}
          className="animate-reaction-burst absolute top-1/2 left-1/2 text-sm"
          style={
            {
              "--dx": `${dx}px`,
              "--dy": `${-22 - (i % 2) * 8}px`,
              animationDelay: `${i * 30}ms`,
            } as React.CSSProperties
          }>
          <Glyph reaction={reaction} />
        </span>
      ))}
    </span>
  );
}

// The full picker's parts (module-level: stable component identities).
const PICKER_PARTS: Partial<EmojiPickerListComponents> = {
  CategoryHeader: ({category, ...props}) => (
    <div {...props} className="bg-overlay text-muted px-1 py-1 text-xs">
      {category.label}
    </div>
  ),
  Emoji: ({emoji, ...props}) => (
    <button
      {...props}
      className="data-[active]:bg-default flex size-8 items-center justify-center text-lg">
      {emoji.emoji}
    </button>
  ),
};

/** The add-a-reaction action: quick picks, the team's emoji, and every other emoji. */
export function ReactionPicker({onReact}: {onReact: (reaction: string) => void}) {
  const [isOpen, setIsOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const {theme} = useWorkspace();
  const pick = (reaction: string) => {
    onReact(reaction);
    setIsOpen(false);
    setShowAll(false);
  };
  return (
    <Popover isOpen={isOpen} onOpenChange={setIsOpen}>
      <ChatMessage.Action aria-label={m.cn_reactions_add()} tooltip={m.cn_reactions_add()}>
        <SmilePlusIcon className="size-4" />
      </ChatMessage.Action>
      <Popover.Content placement="top end">
        <Popover.Dialog
          aria-label={m.cn_reactions_dialog_aria()}
          className="flex w-72 flex-col gap-1 p-1">
          <div className="flex flex-wrap gap-0.5">
            {QUICK.map(emoji => (
              <Button
                key={emoji}
                isIconOnly
                size="sm"
                variant="ghost"
                aria-label={emoji}
                onPress={() => pick(emoji)}>
                <span className="text-base leading-none">{emoji}</span>
              </Button>
            ))}
          </div>
          {(theme.customEmoji?.length ?? 0) > 0 && (
            <div className="border-separator flex flex-wrap gap-0.5 border-t pt-1">
              {theme.customEmoji!.map(e => (
                <IconButton
                  key={e.name}
                  size="sm"
                  variant="ghost"
                  label={`:${e.name}:`}
                  onPress={() => pick(`:${e.name}:`)}>
                  <Glyph reaction={`:${e.name}:`} className="size-5" />
                </IconButton>
              ))}
            </div>
          )}
          {showAll ? (
            <EmojiPicker.Root
              className="border-separator flex h-64 flex-col border-t pt-1"
              columns={8}
              onEmojiSelect={({emoji}) => pick(emoji)}>
              <EmojiPicker.Search
                aria-label={m.cn_reactions_search_aria()}
                placeholder={m.cn_reactions_search_placeholder()}
                className="bg-default mb-1 px-2 py-1 text-sm outline-none"
                autoFocus
              />
              <EmojiPicker.Viewport className="relative flex-1">
                <EmojiPicker.Loading className="text-muted flex h-full items-center justify-center">
                  <Spinner size="sm" />
                </EmojiPicker.Loading>
                <EmojiPicker.Empty className="text-muted p-4 text-center text-sm">
                  {m.cn_reactions_empty()}
                </EmojiPicker.Empty>
                <EmojiPicker.List components={PICKER_PARTS} />
              </EmojiPicker.Viewport>
            </EmojiPicker.Root>
          ) : (
            <Button size="sm" variant="ghost" onPress={() => setShowAll(true)}>
              {m.cn_reactions_more()}
            </Button>
          )}
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

/** A message's reaction counts; pressing one adds yours (with a little burst) or takes it back. */
export function Reactions({
  reactions,
  isMine,
  onReact,
}: {
  reactions: Record<string, number>;
  /** Whether you've given this reaction (it shows selected, and pressing it takes it back). */
  isMine: (reaction: string) => boolean;
  onReact: (reaction: string) => void;
}) {
  // The most recent burst, keyed so pressing again replays it.
  const [burst, setBurst] = useState<{reaction: string; key: number} | null>(null);
  // Reactions already there when the message showed: the rest arrived live, and pop in.
  const [initial] = useState(
    () => new Set(Object.keys(reactions).filter(reaction => (reactions[reaction] ?? 0) > 0))
  );
  const present = Object.entries(reactions).filter(([, count]) => count > 0);
  if (present.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {present.map(([reaction, count]) => (
        <span
          key={reaction}
          className={cn("relative", !initial.has(reaction) && "animate-reaction-pop")}>
          <EmojiReactionButton
            size="sm"
            aria-label={`${LEGACY[reaction] ?? reaction}: ${count}`}
            isSelected={isMine(reaction)}
            onChange={() => {
              if (!isMine(reaction)) setBurst({reaction, key: Date.now()});
              onReact(reaction);
            }}>
            <EmojiReactionButton.Emoji>
              <Glyph reaction={reaction} />
            </EmojiReactionButton.Emoji>
            {/* Rolls to the new count as teammates react. */}
            <EmojiReactionButton.Count>
              <NumberFlow value={count} />
            </EmojiReactionButton.Count>
          </EmojiReactionButton>
          {burst?.reaction === reaction && <Burst key={burst.key} reaction={reaction} />}
        </span>
      ))}
    </div>
  );
}
