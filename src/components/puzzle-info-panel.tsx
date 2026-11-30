import {
  Button,
  buttonVariants,
  Chip,
  Dropdown,
  InputGroup,
  Label,
  ListBox,
  Tooltip,
} from "@heroui/react";
import {useMutation, useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import {
  ChevronRightIcon,
  EditIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  LinkIcon,
  TableIcon,
  TrashIcon,
  SirenIcon,
} from "lucide-react";
import {type ReactNode, useEffect, useRef, useState} from "react";
import {toast} from "sonner";
import {cn} from "tailwind-variants";

import {CommentBox} from "@/components/comment-box";
import {CopiedIcon, useCopied} from "@/components/copy-feedback";
import {useDecryptOnChange} from "@/components/decrypted-text";
import {DeletePuzzleDialog} from "@/components/delete-puzzle-dialog";
import {EditPuzzleDialog} from "@/components/edit-puzzle-dialog";
import {useAppForm} from "@/components/form";
import {PuzzleGuesses} from "@/components/guess-queue";
import {IconButton} from "@/components/icon-button";
import {PuzzleName} from "@/components/page-transition";
import {HelpedToggle, PuzzleContributorAvatars} from "@/components/puzzle-contributors";
import {SavedGlow} from "@/components/saved-flash";
import {SolveSpark} from "@/components/solve-spark";
import {SwarmDialog} from "@/components/swarm-dialog";
import {useIsReadOnly} from "@/hooks/use-is-read-only";
import {useWorkspace} from "@/hooks/use-workspace";
import {track} from "@/lib/analytics";
import {formatAnswers, solvedByAnswer, splitAnswers, withAnswerEdits} from "@/lib/answers";
import {orpc} from "@/lib/orpc";
import {
  getColorClassNamesForPuzzleImportances,
  getPuzzleImportances,
} from "@/lib/puzzleImportances";
import {
  getBgColorClassNamesForPuzzleStatusNoHover,
  getPuzzleStatusGroups,
  getPuzzleStatusOptions,
  StatusDot,
} from "@/lib/puzzleStatuses";
import {applyTagEdit} from "@/lib/tag-changes";
import {workspaceMutations} from "@/lib/workspace-mutations";
import {m} from "@/paraglide/messages";
import type {RouterInputs} from "@/server/router";

/** Sets a field's value without counting as an edit (no listeners, no touched/dirty state). */
const QUIETLY = {dontRunListeners: true, dontUpdateMeta: true, dontValidate: true} as const;

/**
 * A puzzle's details beside its sheet: answer, status, importance, tags, who helped, guesses, notes,
 * and where it sits (round, meta, feeders), each editable in place. On the puzzle page, and in the
 * Chrome extension's sidebar on the hunt's own page for it.
 */
export function PuzzleInfoPanel({
  workspaceSlug,
  puzzle,
  shareUrl,
  onDeleted,
  primaryLink,
  headerEnd,
}: {
  workspaceSlug: string;
  /** The puzzle's page in WOW, for "Copy link". */
  shareUrl: string;
  /** After the puzzle is deleted from here. */
  onDeleted: () => void;
  /**
   * The header's labelled link. By default "Open puzzle" (the hunt's page); the Chrome extension,
   * shown on that page, links to the puzzle in WOW instead.
   */
  primaryLink?: ReactNode;
  /** More header controls, at its end (the extension's collapse button). */
  headerEnd?: ReactNode;
  puzzle: {
    comment: string | null;
    commentUpdatedAt: Date | null;
    commentUpdatedBy: string | null;
    id: string;
    roundId: string;
    parentPuzzleId: string | null;
    name: string;
    link: string | null;
    googleSpreadsheetId: string | null;
    answer: string | null;
    answerCount: number;
    status: string | null;
    importance: string | null;
    childPuzzles: {id: string; answer: string | null; name: string}[];
    isMetaPuzzle: boolean;
    tags: string[];
    contributorIds: string[];
  };
}) {
  const workspace = useWorkspace();
  // Archived: the fields show the puzzle as it was left, and can't be changed.
  const isReadOnly = useIsReadOnly();
  const puzzleUpdateMutation = useMutation(workspaceMutations.puzzles.update());
  const update = (fields: Omit<RouterInputs["puzzles"]["update"], "workspaceSlug" | "id">) =>
    puzzleUpdateMutation.mutate({workspaceSlug, id: puzzle.id, ...fields});
  // Each field commits as soon as it's edited, and sends only its own change: sending them all
  // would put back whatever a teammate changed in the others meanwhile. Otherwise the fields follow
  // `puzzle` (this change's overlay, then the server and other solvers' edits, see the effect
  // below); only the answer, while it's being typed into, holds on to its own value.
  // The answer you last saved here, so it doesn't decrypt back at you; a teammate's does.
  const [committedAnswer, setCommittedAnswer] = useState<string | null>(null);
  // When you last saved an answer here: the field glows green with a check (saved-flash.tsx).
  const [answerSavedAt, setAnswerSavedAt] = useState<number | null>(null);
  const decryptingAnswer = useDecryptOnChange(puzzle.answer ?? "", committedAnswer);
  const form = useAppForm({
    defaultValues: {
      answer: puzzle.answer ?? "",
      // React Aria collection keys can't be null, so the "None" status option uses "".
      status: puzzle.status ?? "",
      importance: puzzle.importance,
      tags: puzzle.tags,
    },
  });
  // The answer when its field was focused, while it is (null otherwise): typing holds it there.
  const answerAtFocus = useRef<string | null>(null);
  // The tags the picker shows, to tell which tag a change added or removed.
  const tagsShown = useRef(puzzle.tags);
  // Once a field has been edited the form stops taking new `defaultValues`, so keep each field in
  // step with the puzzle by hand.
  useEffect(() => {
    const answer = puzzle.answer ?? "";
    if (answerAtFocus.current === null && form.getFieldValue("answer") !== answer) {
      form.setFieldValue("answer", answer, QUIETLY);
    }
    const status = puzzle.status ?? "";
    if (form.getFieldValue("status") !== status) form.setFieldValue("status", status, QUIETLY);
    if (form.getFieldValue("importance") !== puzzle.importance) {
      form.setFieldValue("importance", puzzle.importance, QUIETLY);
    }
    if (form.getFieldValue("tags").join("\n") !== puzzle.tags.join("\n")) {
      form.setFieldValue("tags", puzzle.tags, QUIETLY);
    }
    tagsShown.current = puzzle.tags;
  }, [form, puzzle.answer, puzzle.status, puzzle.importance, puzzle.tags]);

  const [isEditPuzzleDialogOpen, setIsEditPuzzleDialogOpen] = useState(false);
  const [isDeletePuzzleDialogOpen, setIsDeletePuzzleDialogOpen] = useState(false);
  const [isSwarmDialogOpen, setIsSwarmDialogOpen] = useState(false);
  // Owners may call a swarm (the server checks too). Read from the members query, not the
  // workspace route, since this panel also shows in the Chrome extension.
  const isOwner =
    useQuery(orpc.workspaces.members.get.queryOptions({input: {workspaceSlug}})).data?.role ===
    "owner";
  // A feeder's siblings: the meta's other feeders, with their answers so far.
  const meta = puzzle.parentPuzzleId
    ? workspace.rounds.flatMap(r => r.puzzles).find(p => p.id === puzzle.parentPuzzleId)
    : undefined;
  const siblings = meta?.childPuzzles.filter(child => child.id !== puzzle.id) ?? [];

  return (
    // Scrolls down only: the solve sparks' canvas reaches past the Status field's edge, which
    // would otherwise add a sideways scroll to the whole panel.
    // Its bottom fades while there's more below, so a splitter cutting through a heading reads as
    // "scroll for more".
    <div className="bg-surface scroll-fade-b flex min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
      {/* Stays put while the fields below scroll, so the name and its actions are always there. */}
      <div className="border-separator bg-surface sticky top-0 z-10 flex shrink-0 items-center gap-1 border-b py-1.5 ps-3 pe-1.5">
        <h2
          dir="auto"
          className="min-w-0 flex-1 truncate text-sm font-semibold rtl:text-right"
          title={puzzle.name}>
          <PuzzleName puzzleId={puzzle.id} name={puzzle.name} />
        </h2>
        {/* Reading the puzzle is what people come here for, so it's a labelled button. */}
        {primaryLink !== undefined
          ? primaryLink
          : puzzle.link && (
              <a
                data-tour="open-puzzle"
                className={buttonVariants({
                  variant: "secondary",
                  size: "sm",
                  // The arrow nudges out on hover: it opens a new tab (styles.css).
                  className: "wow-external-nudge shrink-0",
                })}
                href={puzzle.link}
                target="_blank"
                rel="noopener noreferrer">
                {m.cn_info_open_puzzle()}
                <ExternalLinkIcon />
              </a>
            )}
        {puzzle.googleSpreadsheetId && (
          <PanelLink
            href={`https://docs.google.com/spreadsheets/d/${puzzle.googleSpreadsheetId}/${isReadOnly ? "preview" : "edit"}`}
            label={m.cn_info_open_google_sheets()}
            icon={<TableIcon />}
          />
        )}
        <Dropdown>
          <IconButton size="sm" variant="ghost" label={m.cn_info_actions()}>
            <EllipsisIcon />
          </IconButton>
          <Dropdown.Popover placement="bottom end">
            <Dropdown.Menu>
              {!isReadOnly && (
                <Dropdown.Item
                  id="edit"
                  textValue={m.cn_info_edit_search()}
                  onAction={() => setIsEditPuzzleDialogOpen(true)}>
                  <EditIcon />
                  <Label>{m.cn_info_edit()}</Label>
                </Dropdown.Item>
              )}
              <Dropdown.Item
                id="copy-link"
                textValue={m.cn_info_copy_link()}
                onAction={() =>
                  void navigator.clipboard.writeText(shareUrl).then(
                    () => toast.success(m.cn_info_link_copied()),
                    () => toast.error(m.cn_info_copy_link_error())
                  )
                }>
                <LinkIcon />
                <Label>{m.cn_info_copy_link()}</Label>
              </Dropdown.Item>
              {/* Owners only (#144): asks every member to come help. */}
              {isOwner && !isReadOnly && (
                <Dropdown.Item
                  id="swarm"
                  textValue={m.cn_info_call_swarm()}
                  onAction={() => setIsSwarmDialogOpen(true)}>
                  <SirenIcon />
                  <Label>{m.cn_info_call_swarm()}</Label>
                </Dropdown.Item>
              )}
              {!isReadOnly && (
                <Dropdown.Item
                  id="delete"
                  textValue={m.cn_info_delete_puzzle()}
                  variant="danger"
                  onAction={() => setIsDeletePuzzleDialogOpen(true)}>
                  <TrashIcon />
                  <Label>
                    {puzzle.isMetaPuzzle ? m.cn_info_delete_meta() : m.cn_info_delete_puzzle()}
                  </Label>
                </Dropdown.Item>
              )}
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
        {isEditPuzzleDialogOpen && (
          <EditPuzzleDialog
            workspaceSlug={workspaceSlug}
            puzzle={puzzle}
            open={isEditPuzzleDialogOpen}
            setOpen={setIsEditPuzzleDialogOpen}
          />
        )}
        {isSwarmDialogOpen && (
          <SwarmDialog
            workspaceSlug={workspaceSlug}
            puzzle={puzzle}
            isOpen={isSwarmDialogOpen}
            onOpenChange={setIsSwarmDialogOpen}
          />
        )}
        {isDeletePuzzleDialogOpen && (
          <DeletePuzzleDialog
            workspaceSlug={workspaceSlug}
            puzzleId={puzzle.id}
            puzzleName={puzzle.name}
            isMetaPuzzle={puzzle.isMetaPuzzle}
            open={isDeletePuzzleDialogOpen}
            setOpen={setIsDeletePuzzleDialogOpen}
            onDeleted={onDeleted}
          />
        )}
        {headerEnd}
      </div>
      <PuzzleContext workspaceSlug={workspaceSlug} puzzle={puzzle} />
      <form.AppForm>
        {/* A property list: muted labels on the left, full-width controls on the right. */}
        <form.Form
          data-tour="puzzle-info"
          className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2 p-3">
          <span className="text-muted self-start pt-2 text-xs">
            {puzzle.answerCount > 1 ? m.cn_info_answers() : m.cn_info_answer()}
          </span>
          {puzzle.answerCount > 1 ? (
            <MultiAnswers workspaceSlug={workspaceSlug} puzzle={puzzle} isReadOnly={isReadOnly} />
          ) : (
            <form.AppField
              name="answer"
              listeners={{
                onBlur: ({fieldApi}) => {
                  const atFocus = answerAtFocus.current;
                  answerAtFocus.current = null;
                  const answer = fieldApi.state.value;
                  // onBlur is called whenever focus is lost. Only save if the answer was changed.
                  // (A missing answer is shown as "", so compare against that: otherwise tabbing
                  // through an empty answer marks the puzzle solved.)
                  if (answer === atFocus || answer === (puzzle.answer ?? "")) {
                    // Show the current answer: a teammate may have changed it meanwhile.
                    form.setFieldValue("answer", puzzle.answer ?? "", QUIETLY);
                    return;
                  }
                  setCommittedAnswer(answer.toUpperCase());
                  setAnswerSavedAt(Date.now());
                  // One request: the answer, and "Solved" with it unless already solved.
                  update({answer, ...solvedByAnswer(answer, puzzle)});
                },
              }}
              children={field => (
                <div className="relative min-w-0 rounded-[inherit]">
                  <InputGroup fullWidth variant="secondary">
                    <field.InputGroupInputField
                      aria-label={m.cn_info_answer()}
                      placeholder={m.cn_info_answer_placeholder()}
                      readOnly={isReadOnly || decryptingAnswer !== null}
                      {...(decryptingAnswer !== null && {value: decryptingAnswer})}
                      className="font-mono whitespace-pre uppercase placeholder:font-sans placeholder:normal-case"
                      onFocus={() => {
                        answerAtFocus.current = field.state.value;
                      }}
                      onKeyDown={e => {
                        // Not the Enter that picks a word in an input method (Chinese, Japanese, …).
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        if (e.key === "Enter") e.currentTarget.blur();
                      }}
                    />
                  </InputGroup>
                  <SavedGlow at={answerSavedAt} />
                </div>
              )}
            />
          )}
          <span className="text-muted text-xs">{m.cn_info_status()}</span>
          <form.AppField
            name="status"
            listeners={{
              // The answer stays whatever the status (as on the board): moving a puzzle back to,
              // say, Extraction shouldn't throw away an answer someone typed. Clear it by hand.
              onChange: ({value}) => update({status: value || null}),
            }}
            children={field => (
              <SolveSpark
                isSolved={field.state.value === "solved" || field.state.value === "backsolved"}>
                <field.SelectField
                  aria-label={m.cn_info_status()}
                  isDisabled={isReadOnly}
                  variant="secondary"
                  fullWidth
                  placeholder={m.cn_info_none()}
                  // The trigger carries the status colour, as rows do on the blackboard ("None": muted).
                  className={cn(
                    getBgColorClassNamesForPuzzleStatusNoHover(field.state.value || null),
                    !field.state.value && "text-muted"
                  )}
                  items={getPuzzleStatusOptions()}>
                  {getPuzzleStatusGroups().map(group => (
                    <ListBox.Section key={group.id} className={group.bgColorNoHover}>
                      {group.values.map(option => (
                        <ListBox.Item
                          key={option.value ?? ""}
                          id={option.value ?? ""}
                          textValue={option.label}>
                          <StatusDot status={option.value} />
                          {option.label}
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      ))}
                    </ListBox.Section>
                  ))}
                </field.SelectField>
              </SolveSpark>
            )}
          />
          <span className="text-muted text-xs">{m.cn_info_importance()}</span>
          <form.AppField
            name="importance"
            listeners={{onChange: ({value}) => update({importance: value})}}
            children={field => (
              <div className="min-w-0">
                <field.SelectField
                  aria-label={m.cn_info_importance()}
                  isDisabled={isReadOnly}
                  variant="secondary"
                  fullWidth
                  placeholder={m.cn_info_not_set()}
                  // Quiet unless it needs attention: only "Important" carries a colour.
                  className={
                    field.state.value === "important"
                      ? getColorClassNamesForPuzzleImportances(field.state.value)
                      : "text-muted"
                  }
                  items={getPuzzleImportances()}>
                  {getPuzzleImportances().map(importance => (
                    <ListBox.Item
                      key={importance.value}
                      id={importance.value}
                      textValue={importance.label}
                      className={importance.color}>
                      <span className="flex items-center gap-2 [&_svg]:size-4">
                        {importance.icon}
                        {importance.label}
                      </span>
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </field.SelectField>
              </div>
            )}
          />
          <span className="text-muted self-start pt-2 text-xs">{m.cn_info_tags()}</span>
          {isReadOnly ? (
            <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-1">
              {puzzle.tags.length > 0 ? (
                puzzle.tags.map(tag => (
                  <Chip key={tag} size="sm" variant="secondary">
                    {tag}
                  </Chip>
                ))
              ) : (
                <span className="text-muted text-sm">{m.cn_info_none()}</span>
              )}
            </div>
          ) : (
            <form.AppField
              name="tags"
              listeners={{
                onChange: ({value: next}) => {
                  // Just this add or remove, applied to the puzzle's latest tags.
                  const tags = applyTagEdit(puzzle.tags, tagsShown.current, next);
                  tagsShown.current = tags;
                  if (tags.join("\n") !== next.join("\n")) {
                    form.setFieldValue("tags", tags, QUIETLY);
                  }
                  update({tags});
                },
              }}
              children={field => (
                <div className="min-w-0">
                  <field.ComboboxMultipleField
                    variant="secondary"
                    className="w-full"
                    items={workspace.tags}
                  />
                </div>
              )}
            />
          )}
          <span className="text-muted text-xs">{m.cn_info_solvers()}</span>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <PuzzleContributorAvatars
              workspaceSlug={workspaceSlug}
              contributorIds={puzzle.contributorIds}
              max={5}
            />
            <HelpedToggle
              workspaceSlug={workspaceSlug}
              puzzleId={puzzle.id}
              contributorIds={puzzle.contributorIds}
            />
          </div>
        </form.Form>
      </form.AppForm>
      <PuzzleGuesses workspaceSlug={workspaceSlug} puzzleId={puzzle.id} />
      {puzzle.childPuzzles.length > 0 && (
        <PuzzleList
          workspaceSlug={workspaceSlug}
          title={m.cn_info_feeder_answers()}
          tour="feeder-answers"
          copyLabel={m.cn_info_copy_feeder_answers_aria()}
          puzzles={puzzle.childPuzzles}
        />
      )}
      {siblings.length > 0 && (
        <PuzzleList
          workspaceSlug={workspaceSlug}
          title={m.cn_info_other_feeders()}
          copyLabel={m.cn_info_copy_other_feeders_aria()}
          puzzles={siblings}
        />
      )}
      <div className="p-3">
        <CommentBox
          comment={puzzle.comment}
          commentUpdatedAt={puzzle.commentUpdatedAt}
          commentUpdatedBy={puzzle.commentUpdatedBy}
          workspaceSlug={workspaceSlug}
          puzzleId={puzzle.id}
        />
      </div>
    </div>
  );
}

/** Where the puzzle sits: its round and (for a feeder) its meta, as links. */
function PuzzleContext({
  workspaceSlug,
  puzzle,
}: {
  workspaceSlug: string;
  puzzle: {roundId: string; parentPuzzleId: string | null};
}) {
  const workspace = useWorkspace();
  const round = workspace.rounds.find(r => r.id === puzzle.roundId);
  const meta = puzzle.parentPuzzleId
    ? round?.puzzles.find(p => p.id === puzzle.parentPuzzleId)
    : undefined;
  if (!round) return null;
  return (
    <nav
      aria-label={m.cn_info_location_aria()}
      className="text-muted flex min-w-0 items-center gap-1 px-3 pt-2 text-xs">
      <Link
        to="/$workspaceSlug"
        params={{workspaceSlug}}
        hash={round.id}
        className="hover:text-foreground min-w-0 truncate">
        {round.name}
      </Link>
      {meta && (
        <>
          <ChevronRightIcon className="size-3 shrink-0 rtl:-scale-x-100" aria-hidden />
          <Link
            to="/$workspaceSlug/puzzles/$puzzleId"
            params={{workspaceSlug, puzzleId: meta.id}}
            className="hover:text-foreground min-w-0 truncate">
            {meta.name}
          </Link>
        </>
      )}
    </nav>
  );
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"]/g, ch => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[ch]!);

/**
 * Copies puzzles as a table, a header row then one puzzle per row (name, answers, letter count),
 * both as tab-separated text (pastes into a sheet's cells) and as an HTML table (pastes as a table
 * into docs, and into sheets that prefer it). Several answers share a cell, " · " between them.
 */
async function copyPuzzlesTable(puzzles: {name: string; answer: string | null}[]) {
  const rows = [
    [m.cn_info_table_puzzle(), m.cn_info_table_answer(), m.cn_info_table_letters()],
    ...puzzles.map(p => {
      const answer = formatAnswers(p.answer);
      const letters = splitAnswers(p.answer)
        .map(a => a.replace(/[^\p{L}]/gu, "").length)
        .join(" · ");
      return [p.name, answer, letters];
    }),
  ].map(row => row.map(cell));
  const tsv = rows.map(row => row.join("\t")).join("\n");
  const html = `<table><thead><tr>${rows[0]!.map(c => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead><tbody>${rows
    .slice(1)
    .map(row => `<tr>${row.map(c => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": new Blob([tsv], {type: "text/plain"}),
        "text/html": new Blob([html], {type: "text/html"}),
      }),
    ]);
  } else {
    await navigator.clipboard.writeText(tsv);
  }
}

function cell(value: string) {
  return value.replace(/[\t\r\n]+/g, " ").trim();
}

/** A list of puzzles with their answers (a meta's feeders, a feeder's siblings), as links. */
function PuzzleList({
  workspaceSlug,
  title,
  copyLabel,
  puzzles,
  tour,
}: {
  workspaceSlug: string;
  title: string;
  /** The guided tour's anchor (`data-tour`), if it points at this list. */
  tour?: string;
  /** The copy button's accessible name. */
  copyLabel: string;
  puzzles: {id: string; name: string; answer: string | null}[];
}) {
  const solved = puzzles.filter(p => p.answer).length;
  const [copied, markCopied] = useCopied();
  return (
    <section className="flex flex-col gap-1.5 p-3" aria-label={title} data-tour={tour}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-muted text-xs font-medium">
          {title}{" "}
          <span dir="ltr" className="tabular-nums">
            ({solved}/{puzzles.length})
          </span>
        </h3>
        <Button
          size="sm"
          variant="ghost"
          className="-my-1.5 h-7 px-2 text-xs"
          aria-label={copyLabel}
          onPress={() => {
            const copying = copyPuzzlesTable(puzzles);
            copying.then(markCopied, () => {});
            toast.promise(copying, {
              success: m.cn_info_table_copied({count: puzzles.length}),
              error: m.cn_info_copy_error(),
            });
            track("feeder_table_copied", {rows: puzzles.length});
          }}>
          <CopiedIcon copied={copied} className="[&_svg]:size-3.5" />
          {copied ? m.cn_info_copied() : m.cn_info_copy_table()}
        </Button>
      </div>
      <ul className="flex flex-col gap-1 text-sm">
        {puzzles.map(child => (
          <li key={child.id} className="flex items-baseline justify-between gap-3">
            <Link
              to="/$workspaceSlug/puzzles/$puzzleId"
              params={{workspaceSlug, puzzleId: child.id}}
              className="min-w-0 truncate hover:underline">
              {child.name}
            </Link>
            <span
              className={cn(
                "shrink-0 font-mono text-xs",
                child.answer ? "text-success" : "text-muted"
              )}>
              {child.answer ? formatAnswers(child.answer) : "—"}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * A puzzle with several answers: a box for each. Committed when you leave a box (Enter does too);
 * once all are in, the puzzle is marked solved, as filling in a single answer does.
 */
function MultiAnswers({
  workspaceSlug,
  puzzle,
  isReadOnly,
}: {
  workspaceSlug: string;
  puzzle: {id: string; answer: string | null; answerCount: number; status: string | null};
  isReadOnly: boolean;
}) {
  const {mutate} = useMutation(workspaceMutations.puzzles.update());
  const found = splitAnswers(puzzle.answer);
  // While you're typing, your drafts; otherwise the puzzle's answers (as teammates change them).
  // Only the boxes you typed in, and what all the boxes showed when you started: saving changes
  // just those answers in the latest ones, so a teammate's answer entered meanwhile stays.
  const [drafts, setDrafts] = useState<{before: string[]; edits: Record<number, string>} | null>(
    null
  );
  const values = Array.from(
    {length: puzzle.answerCount},
    (_, i) => drafts?.edits[i] ?? found[i] ?? ""
  );
  const commit = () => {
    if (drafts === null) return;
    const answer = withAnswerEdits(puzzle.answer, drafts.before, drafts.edits);
    setDrafts(null);
    if (answer === (puzzle.answer || null)) return;
    mutate({workspaceSlug, id: puzzle.id, answer: answer ?? "", ...solvedByAnswer(answer, puzzle)});
  };
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {values.map((value, i) => (
        // oxlint-disable-next-line react/no-array-index-key -- the boxes are positions (answer 1, 2, …), not items.
        <InputGroup key={i} fullWidth variant="secondary">
          <InputGroup.Prefix className="text-muted w-6 justify-center text-xs tabular-nums">
            {i + 1}
          </InputGroup.Prefix>
          <InputGroup.Input
            aria-label={m.cn_info_answer_n({n: i + 1})}
            placeholder={m.cn_info_answer_n_placeholder()}
            readOnly={isReadOnly}
            value={value}
            onChange={e => {
              const typed = e.target.value;
              setDrafts(d => ({before: d?.before ?? values, edits: {...d?.edits, [i]: typed}}));
            }}
            onBlur={commit}
            onKeyDown={e => {
              // Not the Enter that picks a word in an input method (Chinese, Japanese, …).
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            className="font-mono uppercase placeholder:font-sans placeholder:normal-case"
          />
        </InputGroup>
      ))}
      <span className="text-muted text-xs tabular-nums">
        {m.cn_info_found_count({found: found.length, total: puzzle.answerCount})}
      </span>
    </div>
  );
}

/** An icon-only link in the panel header, labelled by a tooltip. */
export function PanelLink({
  href,
  label,
  icon,
}: {
  href: string;
  label: string;
  icon: React.ReactNode;
}) {
  return (
    <Tooltip>
      <Tooltip.Trigger>
        <a
          aria-label={label}
          className={buttonVariants({variant: "ghost", size: "sm", isIconOnly: true})}
          href={href}
          target="_blank"
          rel="noopener noreferrer">
          {icon}
        </a>
      </Tooltip.Trigger>
      <Tooltip.Content>{label}</Tooltip.Content>
    </Tooltip>
  );
}
