import {Command} from "@heroui-pro/react";
import {Kbd} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import {useNavigate} from "@tanstack/react-router";
import {
  CompassIcon,
  HeadphoneOffIcon,
  HeadphonesIcon,
  MicIcon,
  MicOffIcon,
  MegaphoneIcon,
  PlusIcon,
  BookOpenIcon,
  HistoryIcon,
  TableIcon,
  InfoIcon,
  LinkIcon,
  PuzzleIcon,
  UserCogIcon,
  SettingsIcon,
  ChartColumnIcon,
  SearchIcon,
} from "lucide-react";
import {useEffect, useState} from "react";

import {AddNewMetaPuzzleDialog} from "@/components/add-new-meta-puzzle-dialog";
import {AddNewPuzzleDialog} from "@/components/add-new-puzzle-dialog";
import {AddNewRoundDialog} from "@/components/add-new-round-dialog";
import {MakeAccouncementDialog} from "@/components/make-announcement-dialog";
import {DOC_PAGES} from "@/docs/registry";
import {useTour} from "@/features/tour/tour-provider";
import {useVoice} from "@/features/voice/voice-provider";
import {VoiceSettingsDialog} from "@/features/voice/voice-settings-entry";
import {linkLabel} from "@/hooks/use-hunt-suggestions";
import {useIsReadOnly} from "@/hooks/use-is-read-only";
import {useWorkspace} from "@/hooks/use-workspace";
import {useSlidingHighlight} from "@/lib/sliding-highlight";
import {m} from "@/paraglide/messages";
import {VOICE_LOBBY} from "@/server/voice";

/** Every word typed appears somewhere, in any order ("feeder keeper" finds "Add a feeder to Keeper's Log"). */
const matchesEveryWord = (textValue: string, inputValue: string) => {
  const text = textValue.toLowerCase();
  return inputValue
    .toLowerCase()
    .split(/\s+/)
    .every(word => text.includes(word));
};

const isMac = typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform);

/** The bold part of a command's name (module-level: a stable component). */
const Strong = ({children}: {children?: React.ReactNode}) => <strong>{children}</strong>;

export function WorkspaceCommandDialog({
  workspaceSlug,
  showSearchBox,
}: {
  workspaceSlug: string;
  /** The box in the header that opens it (the board has a search box of its own). */
  showSearchBox: boolean;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      // By the key's place as well as its letter: with Caps Lock on it's "K", and with another
      // layout (Arabic, say) it's another letter altogether.
      if ((e.code === "KeyK" || e.key.toLowerCase() === "k") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen(prev => !prev);
      }
    };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, []);
  const workspace = useWorkspace();
  // A read-only (archived) workspace only offers the actions that change nothing.
  const isReadOnly = useIsReadOnly();
  const navigate = useNavigate();
  const tour = useTour();
  const voice = useVoice();
  // What an action opened (the palette closes; the dialog takes over).
  const [dialog, setDialog] = useState<
    | {type: "round"}
    | {type: "meta"; roundId: string}
    | {type: "puzzle"; roundId: string; parentPuzzleId?: string}
    | {type: "announce"}
    | {type: "voiceSettings"}
    | null
  >(null);
  const run = (action: () => void) => {
    action();
    setOpen(false);
  };
  const inLobby = voice.room === VOICE_LOBBY;
  // The highlight slides between results as you arrow through them.
  useSlidingHighlight(open, ".command__list");
  // ⌘K / Ctrl+K opens it anywhere, and so does the search box in the header (wider screens).
  return (
    <>
      {showSearchBox && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="bg-default text-muted hover:text-foreground hidden h-8 w-52 shrink-0 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-sm transition-colors lg:flex">
          <SearchIcon className="size-4 shrink-0" />
          <span className="flex-1 truncate text-start">{m.cn_command_trigger()}</span>
          <Kbd variant="light" className="text-xs">
            <Kbd.Abbr keyValue={isMac ? "command" : "ctrl"} />
            <Kbd.Content>K</Kbd.Content>
          </Kbd>
        </button>
      )}
      <Command>
        <Command.Backdrop isOpen={open} onOpenChange={setOpen}>
          <Command.Container>
            <Command.Dialog filter={matchesEveryWord}>
              <Command.InputGroup>
                <Command.InputGroup.Input placeholder={m.cn_command_placeholder()} />
                <Command.InputGroup.ClearButton />
              </Command.InputGroup>
              <Command.List
                renderEmptyState={() => (
                  <div className="text-muted flex h-12 items-center justify-center text-sm">
                    {m.cn_command_no_results()}
                  </div>
                )}>
                {/* Things to do, not just places to go. Searchable: "add tide", "feeder keeper". */}
                <Command.Group heading={m.cn_command_group_actions()}>
                  {!isReadOnly && (
                    <Command.Item
                      textValue={m.cn_command_add_round_search()}
                      onAction={() => run(() => setDialog({type: "round"}))}>
                      <PlusIcon />
                      <span>{m.cn_command_add_round()}</span>
                    </Command.Item>
                  )}
                  {!isReadOnly && (
                    <Command.Item
                      textValue={m.cn_command_announce_search()}
                      onAction={() => run(() => setDialog({type: "announce"}))}>
                      <MegaphoneIcon />
                      <span>{m.cn_command_announce()}</span>
                    </Command.Item>
                  )}
                  <Command.Item
                    textValue={
                      inLobby ? m.cn_command_leave_lobby_search() : m.cn_command_join_lobby_search()
                    }
                    onAction={() =>
                      run(() => (inLobby ? voice.leave() : void voice.join(VOICE_LOBBY)))
                    }>
                    <HeadphonesIcon />
                    <span>{inLobby ? m.cn_command_leave_lobby() : m.cn_command_join_lobby()}</span>
                  </Command.Item>
                  {/* The call's own shortcuts (⌘⇧M, ⌘⇧D) work outside the palette too. */}
                  {voice.room !== null && (
                    <Command.Item
                      textValue={
                        voice.muted
                          ? m.core_voice_cmd_unmute_search()
                          : m.core_voice_cmd_mute_search()
                      }
                      onAction={() => run(voice.toggleMute)}>
                      {voice.muted ? <MicIcon /> : <MicOffIcon />}
                      <span>{voice.muted ? m.core_voice_unmute() : m.core_voice_mute()}</span>
                      <Kbd className="ms-auto" variant="light">
                        <Kbd.Abbr keyValue={isMac ? "command" : "ctrl"} />
                        <Kbd.Abbr keyValue="shift" />
                        <Kbd.Content>M</Kbd.Content>
                      </Kbd>
                    </Command.Item>
                  )}
                  {voice.room !== null && (
                    <Command.Item
                      textValue={
                        voice.deafened
                          ? m.core_voice_cmd_undeafen_search()
                          : m.core_voice_cmd_deafen_search()
                      }
                      onAction={() => run(voice.toggleDeafen)}>
                      {voice.deafened ? <HeadphonesIcon /> : <HeadphoneOffIcon />}
                      <span>
                        {voice.deafened ? m.core_voice_undeafen() : m.core_voice_deafen()}
                      </span>
                      <Kbd className="ms-auto" variant="light">
                        <Kbd.Abbr keyValue={isMac ? "command" : "ctrl"} />
                        <Kbd.Abbr keyValue="shift" />
                        <Kbd.Content>D</Kbd.Content>
                      </Kbd>
                    </Command.Item>
                  )}
                  <Command.Item
                    textValue={m.core_voice_cmd_settings_search()}
                    onAction={() => run(() => setDialog({type: "voiceSettings"}))}>
                    <SettingsIcon />
                    <span>{m.core_voice_settings_title()}</span>
                  </Command.Item>
                  {!isReadOnly &&
                    workspace.rounds.map(round => (
                      <Command.Item
                        key={`meta-${round.id}`}
                        textValue={m.cn_command_add_meta_search({round: round.name})}
                        onAction={() => run(() => setDialog({type: "meta", roundId: round.id}))}>
                        <PlusIcon />
                        <span>
                          <ParaglideMessage
                            message={m.cn_command_add_meta}
                            inputs={{round: round.name}}
                            markup={{b: Strong}}
                          />
                        </span>
                      </Command.Item>
                    ))}
                  {!isReadOnly &&
                    workspace.rounds.map(round => (
                      <Command.Item
                        key={`puzzle-${round.id}`}
                        textValue={m.cn_command_add_puzzle_search({round: round.name})}
                        onAction={() => run(() => setDialog({type: "puzzle", roundId: round.id}))}>
                        <PlusIcon />
                        <span>
                          <ParaglideMessage
                            message={m.cn_command_add_puzzle}
                            inputs={{round: round.name}}
                            markup={{b: Strong}}
                          />
                        </span>
                      </Command.Item>
                    ))}
                  {!isReadOnly &&
                    workspace.rounds.flatMap(round =>
                      round.metaPuzzles.map(meta => (
                        <Command.Item
                          key={`feeder-${meta.id}`}
                          textValue={m.cn_command_add_feeder_search({meta: meta.name})}
                          onAction={() =>
                            run(() =>
                              setDialog({
                                type: "puzzle",
                                roundId: round.id,
                                parentPuzzleId: meta.id,
                              })
                            )
                          }>
                          <PlusIcon />
                          <span>
                            <ParaglideMessage
                              message={m.cn_command_add_feeder}
                              inputs={{meta: meta.name}}
                              markup={{b: Strong}}
                            />
                          </span>
                        </Command.Item>
                      ))
                    )}
                </Command.Group>
                <Command.Group heading={m.cn_command_group_workspace()}>
                  <Command.Item
                    textValue={m.cn_command_board_search()}
                    onAction={() => {
                      void navigate({to: "/$workspaceSlug", params: {workspaceSlug}});
                      setOpen(false);
                    }}>
                    <TableIcon />
                    <span>{m.cn_command_board()}</span>
                  </Command.Item>
                  <Command.Item
                    textValue={m.cn_command_stats_search()}
                    onAction={() => {
                      void navigate({to: "/$workspaceSlug/recap", params: {workspaceSlug}});
                      setOpen(false);
                    }}>
                    <ChartColumnIcon />
                    <span>{m.cn_command_stats()}</span>
                  </Command.Item>
                  <Command.Item
                    textValue={m.cn_command_settings()}
                    onAction={() => {
                      void navigate({to: "/$workspaceSlug/settings", params: {workspaceSlug}});
                      setOpen(false);
                    }}>
                    <SettingsIcon />
                    <span>{m.cn_command_settings()}</span>
                  </Command.Item>
                  <Command.Item
                    textValue={m.cn_command_activity_log()}
                    onAction={() => {
                      void navigate({to: "/$workspaceSlug/activity-log", params: {workspaceSlug}});
                      setOpen(false);
                    }}>
                    <HistoryIcon />
                    <span>{m.cn_command_activity_log()}</span>
                  </Command.Item>
                  <Command.Item
                    textValue={m.cn_command_help()}
                    onAction={() => {
                      void navigate({to: "/$workspaceSlug/help", params: {workspaceSlug}});
                      setOpen(false);
                    }}>
                    <InfoIcon />
                    <span>{m.cn_command_help()}</span>
                  </Command.Item>
                  {tour && (
                    <Command.Item
                      textValue={m.cn_command_tour()}
                      onAction={() => {
                        tour.start();
                        setOpen(false);
                      }}>
                      <CompassIcon />
                      <span>{m.cn_command_tour()}</span>
                    </Command.Item>
                  )}
                </Command.Group>
                {/* Every docs page, opened in the workspace's Help tab. */}
                <Command.Group heading={m.cn_command_group_help()}>
                  {DOC_PAGES.filter(page => page.slug).map(page => (
                    <Command.Item
                      key={page.slug}
                      textValue={`${page.title} ${page.section}`}
                      onAction={() => {
                        void navigate({
                          to: "/$workspaceSlug/help/$",
                          params: {workspaceSlug, _splat: page.slug},
                        });
                        setOpen(false);
                      }}>
                      <BookOpenIcon />
                      <span>{page.title}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
                <Command.Group heading={m.cn_command_group_puzzles()}>
                  {workspace.rounds
                    .flatMap(round => round.puzzles)
                    .map(puzzle => (
                      <Command.Item
                        key={puzzle.id}
                        textValue={puzzle.name}
                        onAction={() => {
                          void navigate({
                            to: "/$workspaceSlug/puzzles/$puzzleId",
                            params: {workspaceSlug, puzzleId: puzzle.id},
                          });
                          setOpen(false);
                        }}>
                        <PuzzleIcon />
                        <bdi>{puzzle.name}</bdi>
                      </Command.Item>
                    ))}
                </Command.Group>
                <Command.Group heading={m.cn_command_group_links()}>
                  {workspace.links.map(link => (
                    <Command.Item
                      key={`${link.name}\n${link.url}`}
                      textValue={linkLabel(link.name)}
                      onAction={() => {
                        // Without an opener, so the team's link can't navigate this tab elsewhere.
                        window.open(link.url, "_blank", "noopener,noreferrer");
                        setOpen(false);
                      }}>
                      <LinkIcon />
                      <bdi>{linkLabel(link.name)}</bdi>
                    </Command.Item>
                  ))}
                </Command.Group>
                <Command.Group heading={m.cn_command_group_account()}>
                  <Command.Item
                    textValue={m.cn_command_account_search()}
                    onAction={() => {
                      void navigate({to: "/profile"});
                      setOpen(false);
                    }}>
                    <UserCogIcon />
                    <span>{m.cn_command_account()}</span>
                  </Command.Item>
                </Command.Group>
              </Command.List>
            </Command.Dialog>
          </Command.Container>
        </Command.Backdrop>
        {/* Mounted only while open, like the board's own dialogs. */}
        <VoiceSettingsDialog
          isOpen={dialog?.type === "voiceSettings"}
          onOpenChange={isOpen => !isOpen && setDialog(null)}
        />
        {dialog?.type === "round" && (
          <AddNewRoundDialog
            workspaceSlug={workspaceSlug}
            open
            setOpen={isOpen => !isOpen && setDialog(null)}
          />
        )}
        {dialog?.type === "meta" && (
          <AddNewMetaPuzzleDialog
            workspaceSlug={workspaceSlug}
            roundId={dialog.roundId}
            open
            setOpen={isOpen => !isOpen && setDialog(null)}
          />
        )}
        {dialog?.type === "puzzle" && (
          <AddNewPuzzleDialog
            workspaceSlug={workspaceSlug}
            roundId={dialog.roundId}
            parentPuzzleId={dialog.parentPuzzleId}
            open
            setOpen={isOpen => !isOpen && setDialog(null)}
          />
        )}
        {dialog?.type === "announce" && (
          <MakeAccouncementDialog
            workspaceSlug={workspaceSlug}
            open
            onOpenChange={isOpen => !isOpen && setDialog(null)}
          />
        )}
      </Command>
    </>
  );
}
