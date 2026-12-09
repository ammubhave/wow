import {Navbar} from "@heroui-pro/react";
import {Tabs, Tooltip} from "@heroui/react";
import {Link, useChildMatches} from "@tanstack/react-router";
import {
  ChartColumnIcon,
  ExternalLinkIcon,
  HistoryIcon,
  InboxIcon,
  CircleQuestionMarkIcon,
  PuzzleIcon,
  SettingsIcon,
  TableIcon,
} from "lucide-react";
import {useEffect, useRef, useState} from "react";

import {GuessQueueButton} from "@/components/guess-queue";
import {IconTooltip, NativeTooltip} from "@/components/icon-button";
import {NotificationBell} from "@/features/notifications/notifications";
import {LobbyButton} from "@/features/voice/voice-ui";
import {linkLabel} from "@/hooks/use-hunt-suggestions";
import {useWorkspace} from "@/hooks/use-workspace";
import {m} from "@/paraglide/messages";
import {Route} from "@/routes/_workspace/$workspaceSlug";

import {HuntClock} from "./hunt-clock";
import {NavUser} from "./nav-user";
import {WorkspaceCommandDialog} from "./workspace-command-dialog";

// Icon-only on purpose, even the current one: these are the least-used destinations, and a fixed
// width keeps each icon in the same place on every page. Hunt links and the current puzzle are
// what solvers reach for, so those get the labels and the space. Labels are message functions,
// called at render so they follow the language.
const SECTIONS = [
  {routeId: "/$workspaceSlug/", path: "", label: m.cn_header_section_board, Icon: TableIcon},
  {
    routeId: "/$workspaceSlug/settings",
    path: "/settings",
    label: m.cn_header_section_settings,
    Icon: SettingsIcon,
  },
  {
    routeId: "/$workspaceSlug/activity-log",
    path: "/activity-log",
    label: m.cn_header_section_activity_log,
    Icon: HistoryIcon,
  },
  // Emails to the workspace's contact address.
  {
    routeId: "/$workspaceSlug/inbox",
    path: "/inbox",
    label: m.cn_header_section_inbox,
    Icon: InboxIcon,
  },
  // The team's pace and the awards race: live during the hunt, the recap after.
  {
    routeId: "/$workspaceSlug/recap",
    path: "/recap",
    label: m.cn_header_section_stats,
    Icon: ChartColumnIcon,
  },
  {
    routeId: "/$workspaceSlug/help",
    path: "/help",
    label: m.cn_header_section_help,
    Icon: CircleQuestionMarkIcon,
  },
] as const;

// How long the pointer rests on an icon before its name shows (like the app's other tooltips).
const HINT_DELAY_MS = 300;

/**
 * The name of the section tab under the pointer, after a short pause. Tabs live in a collection,
 * so they can't be wrapped in a tooltip trigger: one tooltip is anchored to whichever is hovered.
 */
function useSectionHint() {
  const tabs = useRef(new Map<string, HTMLElement>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [hint, setHint] = useState<{id: string; anchor: HTMLElement} | null>(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onHoverChange = (id: string, hovering: boolean) => {
    clearTimeout(timer.current);
    if (hovering) {
      timer.current = setTimeout(() => {
        const anchor = tabs.current.get(id);
        if (anchor) setHint({id, anchor});
      }, HINT_DELAY_MS);
    } else setHint(current => (current?.id === id ? null : current));
  };
  const tabRef = (id: string) => (element: HTMLElement | null) => {
    if (element) tabs.current.set(id, element);
    else tabs.current.delete(id);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setHint(null);
  };
  // The tooltip closing itself (Escape) hides it without cancelling a hint that's on its way.
  const dismiss = () => setHint(null);
  return {hint: hint?.id ?? null, anchor: hint?.anchor, onHoverChange, tabRef, hide, dismiss};
}

export function WorkspaceHeader() {
  const {workspaceSlug} = Route.useParams();
  const workspace = useWorkspace();
  const childMatches = useChildMatches();
  // None on a mistyped URL inside the workspace (the not-found page).
  const match = childMatches.at(-1);
  const currentSection = childMatches[1]?.fullPath ?? childMatches[0]?.fullPath;

  const newPuzzleId =
    match?.routeId === "/_workspace/$workspaceSlug/puzzles/$puzzleId"
      ? match.params.puzzleId
      : undefined;
  // The last puzzle you had open, for the header's way back to it (the header stays mounted while
  // you move around the workspace).
  const [lastPuzzleId, setLastPuzzleId] = useState(newPuzzleId);
  if (newPuzzleId && newPuzzleId !== lastPuzzleId) setLastPuzzleId(newPuzzleId);
  const puzzleId = newPuzzleId ?? lastPuzzleId;
  const puzzle = workspace.rounds.flatMap(round => round.puzzles).find(p => p.id === puzzleId);
  const puzzleHref = puzzle && `/${workspaceSlug}/puzzles/${puzzle.id}`;
  const sectionHint = useSectionHint();
  const selectedKey = newPuzzleId ? "puzzle" : currentSection;
  const hinted = SECTIONS.find(section => section.routeId === sectionHint.hint);

  return (
    <Navbar aria-label={m.cn_header_nav_aria()} maxWidth="full" size="sm" shouldBlockScroll={false}>
      <Navbar.Header>
        <IconTooltip label={m.cn_header_toggle_menu()}>
          <Navbar.MenuToggle className="md:hidden" />
        </IconTooltip>
        <Navbar.Brand>
          <NativeTooltip label={m.cn_header_all_workspaces()}>
            <Link to="/workspaces" aria-label={m.cn_header_all_workspaces()}>
              {/* The team's emoji, if it picked one (Settings › Look). */}
              {workspace.theme.emoji ? (
                <span className="text-lg leading-none">{workspace.theme.emoji}</span>
              ) : (
                <img src="/favicon.ico" alt="" className="size-5 rounded-full" />
              )}
            </Link>
          </NativeTooltip>
        </Navbar.Brand>
        {/* Phones have no tabs: on a puzzle, its name says where you are. */}
        {newPuzzleId && puzzle && (
          <span dir="auto" className="min-w-0 truncate text-sm font-medium md:hidden">
            {puzzle.name}
          </span>
        )}
        {/* Real links (⌘/middle-click work) with a segmented look. Sections are icon-only (their names
            show on hover); the current puzzle always shows its name. */}
        <Tabs selectedKey={selectedKey} className="hidden md:flex">
          <Tabs.ListContainer>
            <Tabs.List
              data-tour="sections"
              aria-label={m.cn_header_sections_aria()}
              className="w-fit">
              {SECTIONS.map(({routeId, path, label, Icon}) => (
                <Tabs.Tab
                  key={routeId}
                  className="w-auto flex-none whitespace-nowrap"
                  id={routeId}
                  href={`/${workspaceSlug}${path}`}
                  aria-label={label()}
                  ref={sectionHint.tabRef(routeId)}
                  onHoverChange={hovering => sectionHint.onHoverChange(routeId, hovering)}
                  onPress={sectionHint.hide}>
                  <Icon className="size-4 shrink-0" />
                  <Tabs.Indicator />
                </Tabs.Tab>
              ))}
              {puzzle && puzzleHref && (
                <Tabs.Tab
                  id="puzzle"
                  href={puzzleHref}
                  className="w-auto min-w-0 flex-none whitespace-nowrap">
                  <Tabs.Separator className="opacity-100!" />
                  <PuzzleIcon className="size-4 shrink-0" />
                  {/* dir="auto" makes its own margins follow the name's direction: the gap is on the icon's side. */}
                  <span dir="auto" className="ml-1.5 max-w-64 truncate rtl:mr-1.5 rtl:ml-0">
                    {puzzle.name}
                  </span>
                  <Tabs.Indicator />
                </Tabs.Tab>
              )}
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>
        {/* The icon-only tabs' names (the current one shows its name already). */}
        <Tooltip
          isOpen={Boolean(hinted && sectionHint.anchor)}
          onOpenChange={open => {
            if (!open) sectionHint.dismiss();
          }}>
          <Tooltip.Content placement="bottom" triggerRef={{current: sectionHint.anchor ?? null}}>
            {hinted?.label()}
          </Tooltip.Content>
        </Tooltip>
        <Navbar.Spacer />
        <Navbar.Content className="min-w-0">
          {/* Not on the board, which has its own search box in the same spot. */}
          <WorkspaceCommandDialog
            workspaceSlug={workspaceSlug}
            showSearchBox={currentSection !== "/$workspaceSlug/"}
          />
          {workspace.links.map(link => (
            <Navbar.Item
              key={`${link.name}\n${link.url}`}
              href={link.url}
              // Phones: in the menu instead (they'd crowd out everything else).
              className="text-foreground wow-external-nudge hidden min-w-0 md:flex">
              {/* Long or many links give way (truncate) before the clock and buttons do. */}
              <Navbar.Label className="max-w-32 truncate">
                <bdi>{linkLabel(link.name)}</bdi>
              </Navbar.Label>
              <ExternalLinkIcon data-slot="icon" />
            </Navbar.Item>
          ))}
          <HuntClock />
          <GuessQueueButton workspaceSlug={workspaceSlug} />
          <NotificationBell workspaceSlug={workspaceSlug} />
          <LobbyButton />
          <Navbar.Separator />
          <NavUser />
        </Navbar.Content>
      </Navbar.Header>
      {/* The menu sizes itself to the screen less the bar's height, but reads the default (taller)
          bar's: give it the small bar's, so it reaches the bottom and covers the footer. */}
      <Navbar.Menu className="[--navbar-height:3rem]">
        {puzzle && puzzleHref && (
          <Navbar.MenuItem href={puzzleHref} isCurrent={newPuzzleId === puzzle.id}>
            {puzzle.name}
          </Navbar.MenuItem>
        )}
        {SECTIONS.map(({routeId, path, label}) => (
          <Navbar.MenuItem
            key={routeId}
            href={`/${workspaceSlug}${path}`}
            isCurrent={currentSection === routeId}>
            {label()}
          </Navbar.MenuItem>
        ))}
        {workspace.links.map(link => (
          <Navbar.MenuItem key={`${link.name}\n${link.url}`} href={link.url} target="_blank">
            {linkLabel(link.name)}
            <ExternalLinkIcon className="size-4" />
          </Navbar.MenuItem>
        ))}
      </Navbar.Menu>
    </Navbar>
  );
}
