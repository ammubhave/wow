import {Button, buttonVariants, Card, ProgressBar} from "@heroui/react";
import {useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import {CalendarClockIcon, CheckIcon, LinkIcon, MailIcon, PlusIcon} from "lucide-react";
import {toast} from "sonner";
import {cn} from "tailwind-variants";

import {CopiedIcon, useCopied} from "@/components/copy-feedback";
import {SpreadsheetChoice, VoiceChoice} from "@/components/workspace-tools";
import {useWorkspace} from "@/hooks/use-workspace";
import {joinLinkWithPassword} from "@/lib/join-password";
import {orpc} from "@/lib/orpc";

/** Which setup steps are done (the checklist ticks, and the board shows it until all are). */
export function useSetupDone(workspaceSlug: string) {
  const workspace = useWorkspace();
  const memberCount =
    useQuery(orpc.workspaces.members.list.queryOptions({input: {workspaceSlug}})).data?.members
      .length ?? 1;
  const sheets =
    workspace.sheetsTool === "builtin" ||
    (workspace.googleConnected && workspace.googleFolderId !== null);
  const voice = workspace.voiceTool === "builtin" || workspace.discordGuildId !== null;
  const team = memberCount > 1;
  const time = workspace.huntStartsAt !== null;
  return {sheets, voice, team, time, memberCount, all: sheets && voice && team && time};
}

/**
 * A new workspace's board, for its owner: the setup steps, each ticking itself off as it's done.
 * Sheets (built-in or Google) and calls (built-in or Discord) are chosen and connected right here,
 * so creating a workspace goes straight to the board. Then the first round (`onAddRound`). Shown
 * until every step is done (and the board has no round).
 */
export function SetupChecklist({
  workspaceSlug,
  onAddRound,
}: {
  workspaceSlug: string;
  onAddRound?: () => void;
}) {
  const workspace = useWorkspace();
  const done = useSetupDone(workspaceSlug);
  const {memberCount} = done;
  const [copied, markCopied] = useCopied();

  const steps = [
    {
      done: done.sheets,
      title: "Choose puzzle sheets",
      status:
        workspace.sheetsTool === "builtin"
          ? "Built-in sheets"
          : workspace.googleFolderId
            ? "Google Sheets, connected"
            : "Google Sheets: connect Google Drive below",
      body: (
        <Card variant="secondary">
          <SpreadsheetChoice
            workspaceSlug={workspaceSlug}
            redirectUrl={`/${workspaceSlug}`}
            hideTitle
          />
        </Card>
      ),
    },
    {
      done: done.voice,
      title: "Choose voice calls",
      status:
        workspace.voiceTool === "builtin"
          ? "WOW calls"
          : workspace.discordGuildId
            ? "Discord, connected"
            : "Discord: connect your server below",
      body: (
        <Card variant="secondary">
          <VoiceChoice workspaceSlug={workspaceSlug} redirectUrl={`/${workspaceSlug}`} hideTitle />
        </Card>
      ),
    },
    {
      done: done.team,
      title: "Invite your team",
      status:
        memberCount > 1
          ? `${memberCount - 1} ${memberCount === 2 ? "member has" : "members have"} joined`
          : "Only you so far",
      body: (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            onPress={() =>
              void navigator.clipboard
                .writeText(joinLinkWithPassword(workspaceSlug, workspace.password ?? ""))
                .then(markCopied, () =>
                  toast.error("Could not copy. Copy the link from Settings › Members.")
                )
            }>
            <CopiedIcon copied={copied} icon={<LinkIcon />} />
            {copied ? "Copied" : "Copy invite link"}
          </Button>
          <Link
            to="/$workspaceSlug/settings/members"
            params={{workspaceSlug}}
            className={buttonVariants({size: "sm", variant: "ghost"})}>
            <MailIcon />
            Invite by email
          </Link>
        </div>
      ),
    },
    {
      done: done.time,
      title: "Set the hunt's start time",
      status: workspace.huntStartsAt
        ? new Date(workspace.huntStartsAt).toLocaleString(undefined, {
            weekday: "short",
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })
        : "Shows a countdown here, and a hunt clock in the header",
      body: (
        <Link
          to="/$workspaceSlug/settings"
          params={{workspaceSlug}}
          className={buttonVariants({size: "sm", variant: "secondary"})}>
          <CalendarClockIcon />
          {workspace.huntStartsAt ? "Change the dates" : "Set the dates"}
        </Link>
      ),
    },
  ];
  const doneCount = steps.filter(step => step.done).length;

  return (
    <section aria-label="Set up your workspace" className="flex w-full max-w-2xl flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">Set up your workspace</h2>
          <span className="text-muted text-xs tabular-nums">
            {doneCount} of {steps.length} done
          </span>
        </div>
        <ProgressBar
          aria-label={`${doneCount} of ${steps.length} setup steps done`}
          value={(doneCount / steps.length) * 100}
          size="sm"
          color={doneCount === steps.length ? "success" : "accent"}>
          <ProgressBar.Track>
            <ProgressBar.Fill className="transition-[width] duration-500 ease-out motion-reduce:transition-none" />
          </ProgressBar.Track>
        </ProgressBar>
      </div>
      <ol className="flex flex-col gap-5">
        {steps.map((step, i) => (
          <li key={step.title} className="flex gap-3">
            <span
              aria-hidden
              className={cn(
                "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors",
                step.done ? "bg-success text-success-foreground" : "bg-default text-muted"
              )}>
              {step.done ? <CheckIcon className="size-3.5" /> : i + 1}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="flex flex-col">
                <span className="text-sm font-medium">
                  {step.title}
                  {step.done && <span className="sr-only"> (done)</span>}
                </span>
                <span className="text-muted text-xs">{step.status}</span>
              </div>
              {step.body}
            </div>
          </li>
        ))}
      </ol>
      {onAddRound && (
        // The last step: the hunt's first round (setup can wait if the hunt has started).
        <div className="border-separator flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <span className="text-muted text-sm">Add a round when the hunt unlocks one.</span>
          <Button data-tour="add-first-round" onPress={onAddRound}>
            <PlusIcon />
            Add a round
          </Button>
        </div>
      )}
    </section>
  );
}
