import {CheckIcon, CopyIcon} from "lucide-react";
import {useEffect, useRef, useState} from "react";
import {cn} from "tailwind-variants";

/** How long a copy button shows its check. */
const SHOWN_MS = 1500;

/** For a copy button: whether it just copied (for a moment), and the call that says it did. */
export function useCopied() {
  const [copied, setCopied] = useState(false);
  const timeout = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timeout.current), []);
  const markCopied = () => {
    setCopied(true);
    window.clearTimeout(timeout.current);
    timeout.current = window.setTimeout(() => setCopied(false), SHOWN_MS);
  };
  return [copied, markCopied] as const;
}

/** A copy button's icon, which turns into a green check that pops in once it has copied. */
export function CopiedIcon({
  copied,
  icon,
  className,
}: {
  copied: boolean;
  /** The icon until then (a copy icon by default). */
  icon?: React.ReactElement;
  className?: string;
}) {
  if (!copied) return <span className={cn("inline-flex", className)}>{icon ?? <CopyIcon />}</span>;
  return (
    <span
      className={cn(
        "text-success animate-in zoom-in-50 spin-in-12 inline-flex duration-200 motion-reduce:animate-none",
        className
      )}>
      <CheckIcon />
    </span>
  );
}
