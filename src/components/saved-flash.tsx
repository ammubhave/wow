import {CheckIcon} from "lucide-react";
import {cn} from "tailwind-variants";

import {m} from "@/paraglide/messages";

/*
 * A moment of "that saved": shown after you change something yourself (an answer, the notes),
 * then gone. Keyed by when it saved, so saving again shows it again. Nothing before the first
 * save (`at` null).
 */

/** "Saved ✓", fading in and out, beside a heading or field. */
export function SavedNote({at, className}: {at: number | null; className?: string}) {
  if (at === null) return null;
  return (
    <span
      key={at}
      aria-hidden
      className={cn(
        "animate-saved-flash text-success flex items-center gap-1 text-xs motion-reduce:hidden",
        className
      )}>
      {m.cn_saved_flash_saved()}
      <CheckIcon className="size-3.5" />
    </span>
  );
}

/** Over a field (its parent must be `relative`): a soft green glow and a check at its end. */
export function SavedGlow({at}: {at: number | null}) {
  if (at === null) return null;
  return (
    <span
      key={at}
      aria-hidden
      className="pointer-events-none absolute inset-0 motion-reduce:hidden">
      <span className="animate-just-added bg-success/15 absolute inset-0 rounded-[inherit]" />
      <CheckIcon className="animate-saved-flash text-success absolute end-2 top-1/2 size-3.5 -translate-y-1/2" />
    </span>
  );
}
