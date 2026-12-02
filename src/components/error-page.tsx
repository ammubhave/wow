import {Button, buttonVariants} from "@heroui/react";
import {Link, useRouter, type ErrorComponentProps} from "@tanstack/react-router";
import {LayoutGridIcon, RotateCwIcon} from "lucide-react";
import {useEffect, useState} from "react";

import {FaultyTerminal} from "@/components/faulty-terminal";
import {PageSkeleton} from "@/components/page-skeletons";
import {canReloadForStaleChunk, isChunkLoadError, reloadForStaleChunk} from "@/lib/stale-chunks";
import {m} from "@/paraglide/messages";

/**
 * The router's error page: a page that failed to load or crashed. Reported to PostHog by the
 * router's `defaultOnCatch`.
 */
export function ErrorPage({error, reset}: ErrorComponentProps) {
  const router = useRouter();
  // The page's code (or a lazy part of it, or its CSS) is from before a deploy and gone from the
  // server: load the page again, which gets the current build, keeping its skeleton up meanwhile.
  // The router reloads for some of these itself, but not for CSS or lazy components. Decided once,
  // since reloading marks it done (stale-chunks.ts), so a second failure shows the error page.
  const [reloading] = useState(() => isChunkLoadError(error) && canReloadForStaleChunk());
  useEffect(() => {
    if (reloading) reloadForStaleChunk();
  }, [reloading]);
  if (reloading) return <PageSkeleton />;
  return (
    <main className="bg-background relative isolate flex min-h-dvh flex-1 flex-col items-center justify-center gap-6 overflow-hidden p-6 text-center">
      {/* A faulty terminal flickering behind the message. */}
      <FaultyTerminal className="absolute inset-0 -z-10" />
      <div className="flex max-w-md flex-col gap-2">
        <h1 className="text-xl font-semibold">{m.pub_error_title()}</h1>
        <p className="text-muted text-sm">{m.pub_error_text()}</p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button
          variant="tertiary"
          onPress={() => {
            reset();
            void router.invalidate();
          }}>
          <RotateCwIcon />
          {m.pub_error_try_again()}
        </Button>
        <Link to="/workspaces" className={buttonVariants({variant: "primary"})}>
          <LayoutGridIcon />
          {m.pub_nav_my_workspaces()}
        </Link>
      </div>
    </main>
  );
}
