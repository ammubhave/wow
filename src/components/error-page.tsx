import {Button, buttonVariants} from "@heroui/react";
import {Link, useRouter, type ErrorComponentProps} from "@tanstack/react-router";
import {LayoutGridIcon, RotateCwIcon} from "lucide-react";

import {FaultyTerminal} from "@/components/faulty-terminal";
import {m} from "@/paraglide/messages";

/**
 * The router's error page: a page that failed to load or crashed. Reported to PostHog by the
 * router's `defaultOnCatch`.
 */
export function ErrorPage({reset}: ErrorComponentProps) {
  const router = useRouter();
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
