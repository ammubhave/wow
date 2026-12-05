import {Resizable} from "@heroui-pro/react/resizable";
import {Button, Drawer, Tooltip} from "@heroui/react";
import {MegaphoneIcon, MessagesSquareIcon, NotebookPenIcon} from "lucide-react";
import * as React from "react";
import {cn} from "tailwind-variants";
import {useMediaQuery} from "usehooks-ts";

import {Optional} from "@/components/optional";
import {useIsReadOnly} from "@/hooks/use-is-read-only";
import {useWorkspace} from "@/hooks/use-workspace";
import {roundPuzzlesInBoardOrder} from "@/lib/board-order";
import {endSide} from "@/lib/direction";
import {getBgColorClassNamesForPuzzleStatus} from "@/lib/puzzleStatuses";
import {m} from "@/paraglide/messages";
import {WorkspaceRoomState} from "@/server/do/workspace";

import {Chat} from "./chat";
import {CommentBox, visibleComment} from "./comment-box";
import {IconButton, IconTooltip} from "./icon-button";
import {MakeAccouncementDialog} from "./make-announcement-dialog";

/**
 * The board's sidebar: team notes, round progress and announcements, above the team chat (with
 * the lobby call). Hidden on phones, where both open in drawers from the board's toolbar.
 */
export function AppSidebar({
  workspaceSlug,
  rounds,
  ...props
}: {workspaceSlug: string; rounds: WorkspaceRoomState["rounds"]} & React.ComponentProps<"div">) {
  // Not rendered at all on phones (not just hidden), so its team chat doesn't connect twice.
  const isWide = useMediaQuery("(min-width: 768px)");
  if (!isWide) return null;
  return (
    <div className="bg-background relative w-80 shrink-0 border-l" {...props}>
      <div className="absolute inset-0 flex">
        <Resizable orientation="vertical">
          {/* Its bottom fades while there's more below, so the splitter doesn't look like it
              cuts a round in half. */}
          <Resizable.Panel defaultSize={40} className="scroll-fade-b flex flex-col overflow-y-auto">
            {/* The onboarding tour points at this. */}
            <div data-tour="sidebar" className="flex flex-1 flex-col">
              <SidebarContents workspaceSlug={workspaceSlug} rounds={rounds} />
            </div>
          </Resizable.Panel>
          <Resizable.Handle type="drag" />
          <Resizable.Panel defaultSize={60} className="flex flex-col">
            <TeamChat />
          </Resizable.Panel>
        </Resizable>
      </div>
    </div>
  );
}

/** The team chat, under its heading. */
function TeamChat() {
  return (
    <section
      data-tour="team-chat"
      aria-label={m.ca_sidebar_team_chat()}
      className="flex min-h-0 flex-1 flex-col">
      <h2 className="text-muted flex items-center gap-1.5 px-3 pt-2 text-xs font-medium">
        <MessagesSquareIcon className="size-3.5" />
        {m.ca_sidebar_team_chat()}
      </h2>
      <Optional area="team chat" retry>
        <Chat />
      </Optional>
    </section>
  );
}

/** On phones, the team chat opens in a drawer from the board's toolbar. */
export function TeamChatDrawerButton() {
  return (
    <Drawer>
      <IconButton
        data-tour="team-chat-button"
        variant="outline"
        label={m.ca_sidebar_team_chat()}
        className="md:hidden">
        <MessagesSquareIcon />
      </IconButton>
      <Drawer.Backdrop>
        <Drawer.Content placement={endSide()}>
          <Drawer.Dialog className="w-[min(24rem,90vw)]">
            <IconTooltip label={m.ca_common_close()}>
              <Drawer.CloseTrigger />
            </IconTooltip>
            <Drawer.Header>
              <Drawer.Heading>{m.ca_sidebar_team_chat()}</Drawer.Heading>
            </Drawer.Header>
            <Drawer.Body className="flex min-h-0 flex-col p-0">
              <Optional area="team chat" retry>
                <Chat />
              </Optional>
            </Drawer.Body>
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>
    </Drawer>
  );
}

/** On phones, the sidebar's contents open in a drawer from the board's toolbar. */
export function SidebarDrawerButton({
  workspaceSlug,
  rounds,
}: {
  workspaceSlug: string;
  rounds: WorkspaceRoomState["rounds"];
}) {
  const [isOpen, setIsOpen] = React.useState(false);
  return (
    <Drawer isOpen={isOpen} onOpenChange={setIsOpen}>
      <IconButton
        data-tour="sidebar-button"
        variant="outline"
        label={m.ca_sidebar_notes_progress()}
        className="md:hidden">
        <NotebookPenIcon />
      </IconButton>
      <Drawer.Backdrop>
        <Drawer.Content placement={endSide()}>
          <Drawer.Dialog className="w-[min(20rem,85vw)]">
            <IconTooltip label={m.ca_common_close()}>
              <Drawer.CloseTrigger />
            </IconTooltip>
            <Drawer.Header>
              <Drawer.Heading>{m.ca_sidebar_notes_progress()}</Drawer.Heading>
            </Drawer.Header>
            <Drawer.Body
              className="flex flex-col p-0"
              // A round or puzzle link scrolls the board to it (see BlackboardPage), which the
              // drawer covers: get out of the way.
              onClick={e => {
                if (e.target instanceof Element && e.target.closest("a[href^='#']")) {
                  setIsOpen(false);
                }
              }}>
              <SidebarContents workspaceSlug={workspaceSlug} rounds={rounds} />
            </Drawer.Body>
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>
    </Drawer>
  );
}

function SidebarContents({
  workspaceSlug,
  rounds,
}: {
  workspaceSlug: string;
  rounds: WorkspaceRoomState["rounds"];
}) {
  const workspace = useWorkspace();
  const isReadOnly = useIsReadOnly();
  return (
    <>
      {/* A read-only workspace's notes can't be added to, so without any there's no notes area. */}
      {/* Only as tall as the notes: empty, it's just the "Add a note" line, leaving the rounds the room. */}
      {(!isReadOnly || visibleComment(workspace.comment)) && (
        <div className="p-2">
          <CommentBox
            workspaceSlug={workspaceSlug}
            comment={workspace.comment}
            commentUpdatedAt={workspace.commentUpdatedAt}
            commentUpdatedBy={workspace.commentUpdatedBy}
          />
        </div>
      )}
      <div className="flex flex-1 flex-col gap-3 p-2 text-xs">
        {rounds.toReversed().map(round => (
          <SidebarRound
            key={round.id}
            round={round}
            allPuzzles={roundPuzzlesInBoardOrder(
              workspace.rounds.find(r => r.id === round.id) ?? round
            )}
          />
        ))}
      </div>
      {!isReadOnly && (
        <div className="p-2">
          <MakeAccouncementDialog
            workspaceSlug={workspaceSlug}
            children={
              <Button variant="outline" size="sm">
                <MegaphoneIcon />
                {m.ca_announce_title()}
              </Button>
            }
          />
        </div>
      )}
    </>
  );
}

/** One round's puzzle squares. */
function SidebarRound({
  round,
  allPuzzles,
}: {
  round: WorkspaceRoomState["rounds"][number];
  /**
   * The round's unfiltered puzzles in board order: numbering matches the board's rows, not the
   * active filter.
   */
  allPuzzles: WorkspaceRoomState["rounds"][number]["puzzles"];
}) {
  const solved = allPuzzles.filter(p => p.status === "solved" || p.status === "backsolved").length;
  // The ones the board's filters leave, in the same order as their numbers.
  const shownIds = new Set(round.puzzles.map(p => p.id));
  const shown = allPuzzles.filter(p => shownIds.has(p.id));
  return (
    // Name and count on one line, the squares on a full-width line below, so long round names and
    // big rounds don't crowd each other.
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <a
          href={"#" + round.id}
          className={cn(
            "text-foreground hover:text-accent truncate font-medium underline-offset-4 hover:underline",
            getBgColorClassNamesForPuzzleStatus(round.status)
          )}>
          {round.name}
        </a>
        <span dir="ltr" className="text-muted shrink-0 tabular-nums">
          {solved}/{allPuzzles.length}
        </span>
      </div>
      {shown.length > 0 && (
        <div className="flex flex-wrap gap-0.5">
          {shown.map(puzzle => {
            const number = allPuzzles.indexOf(puzzle) + 1;
            return (
              <Tooltip key={puzzle.id} delay={0}>
                <Tooltip.Trigger>
                  <a
                    // The tooltip only describes; give the bare number square a real name.
                    aria-label={`${number}. ${puzzle.name}`}
                    className={cn(
                      "text-muted hover:text-foreground flex size-5 items-center justify-center border text-[10px] tabular-nums",
                      getBgColorClassNamesForPuzzleStatus(puzzle.status)
                    )}
                    href={"#" + puzzle.id}>
                    {number}
                  </a>
                </Tooltip.Trigger>
                <Tooltip.Content>
                  <bdi>{puzzle.name}</bdi>
                </Tooltip.Content>
              </Tooltip>
            );
          })}
        </div>
      )}
    </div>
  );
}
