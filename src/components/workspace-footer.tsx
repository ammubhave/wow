import {buttonVariants} from "@heroui/react";
import {Link} from "@tanstack/react-router";
import {HistoryIcon} from "lucide-react";
import {cn} from "tailwind-variants";

import {NativeTooltip} from "@/components/icon-button";
import {PresencesCard} from "@/components/presences-card";
import {useWorkspace} from "@/hooks/use-workspace";
import {mergeActivity} from "@/lib/activity-merge";
import {useMountedAt} from "@/lib/arrivals";
import {m} from "@/paraglide/messages";
import {Route} from "@/routes/_workspace/$workspaceSlug";

import {ActivityLogItem} from "./activity-log";
import {WorkspaceSwitcher} from "./nav-workspace";

export function WorkspaceFooter() {
  const {workspaceSlug} = Route.useParams();
  const workspace = useWorkspace();
  // An answer and its solve read as one line (see mergeActivity).
  const latest = mergeActivity(workspace.activityLogEntries.slice(0, 20))[0];
  const openedAt = useMountedAt();
  return (
    <footer className="bg-background flex w-full items-center border-t">
      {/* On a phone the hunt's name gives way (truncates) so the "online" count always fits. */}
      <div className="flex min-w-0 shrink items-center px-1 md:shrink-0">
        <WorkspaceSwitcher workspaceSlug={workspaceSlug} />
      </div>
      <div className="flex h-(--header-height) shrink-0 items-center justify-end gap-2 px-2 md:w-full md:shrink">
        {/* No room on phones for the latest activity (the Activity log is in the menu). */}
        <div className="hidden flex-1 items-center justify-end overflow-hidden md:flex">
          {latest && (
            <div className="flex min-w-0 items-center overflow-hidden px-3">
              <NativeTooltip label={m.cn_footer_activity_log()}>
                <Link
                  className={buttonVariants({variant: "ghost"})}
                  to="/$workspaceSlug/activity-log"
                  params={{workspaceSlug}}
                  aria-label={m.cn_footer_activity_log()}>
                  <HistoryIcon className="text-muted shrink-0" />
                </Link>
              </NativeTooltip>
              {/* A new entry rolls up into place (not the one there when the page opened). */}
              <div
                key={latest.activity_log_entry.id}
                className={cn(
                  "flex min-w-0",
                  new Date(latest.activity_log_entry.createdAt).getTime() > openedAt &&
                    "animate-in fade-in slide-in-from-bottom-3 duration-300 ease-out motion-reduce:animate-none"
                )}>
                <ActivityLogItem relativeTime truncate showIcon={false} activityItem={latest} />
              </div>
            </div>
          )}
        </div>
        <PresencesCard id={workspaceSlug} />
      </div>
    </footer>
  );
}
