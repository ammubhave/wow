import {Modal} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import {ORPCError} from "@orpc/client";
import {useMutation} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import {toast} from "sonner";
import {z} from "zod";

import {IconTooltip} from "@/components/icon-button";
import {useWorkspace} from "@/hooks/use-workspace";
import {newest} from "@/lib/board-order";
import {errorMessage} from "@/lib/errors";
import {newId, workspaceMutations} from "@/lib/workspace-mutations";
import {m} from "@/paraglide/messages";

import {ControlledModal} from "./controlled-dialog";
import {useAppForm} from "./form";
import {isRoundPlacement, PlacementOptions} from "./placement-options";

function PuzzleAddedDescription({
  workspaceSlug,
  puzzleId,
  puzzleName,
}: {
  workspaceSlug: string;
  puzzleId: string;
  puzzleName: string;
}) {
  return (
    <>
      <ParaglideMessage
        message={m.ca_add_puzzle_go_to}
        inputs={{puzzleName}}
        markup={{
          link: ({children}) => (
            <Link
              to="/$workspaceSlug/puzzles/$puzzleId"
              params={{workspaceSlug, puzzleId}}
              className="hover:underline">
              {children}
            </Link>
          ),
        }}
      />
    </>
  );
}

function showPuzzleAddedToast(workspaceSlug: string, puzzle: {id: string; name: string}) {
  toast.success(m.ca_add_puzzle_added_toast(), {
    description: (
      <PuzzleAddedDescription
        workspaceSlug={workspaceSlug}
        puzzleId={puzzle.id}
        puzzleName={puzzle.name}
      />
    ),
  });
}

function showAlreadyAddedToast(workspaceSlug: string, puzzle: {id: string; name: string | null}) {
  toast.info(m.ca_add_puzzle_already_added_toast(), {
    description: (
      <PuzzleAddedDescription
        workspaceSlug={workspaceSlug}
        puzzleId={puzzle.id}
        puzzleName={puzzle.name ?? m.ca_add_puzzle_fallback_name()}
      />
    ),
  });
}

const duplicateSchema = z.object({puzzleId: z.string().nullable(), name: z.string().nullable()});

/**
 * Says, as you type, when the puzzle seems to be on the board already: one with the same link
 * (the server won't add a second), or with the same name (which can be fine: some hunts reuse
 * names, so it's only a heads-up).
 */
function AlreadyOnBoard({
  workspaceSlug,
  name,
  link,
  onOpen,
}: {
  workspaceSlug: string;
  name: string;
  link: string;
  onOpen: () => void;
}) {
  const {rounds} = useWorkspace();
  const wantedLink = link.trim();
  const wantedName = name.trim().toLowerCase();
  const all = rounds.flatMap(round => round.puzzles.map(puzzle => ({puzzle, round})));
  const byLink = wantedLink
    ? all.find(({puzzle}) => puzzle.link?.trim() === wantedLink)
    : undefined;
  const byName =
    !byLink && wantedName
      ? all.find(({puzzle}) => puzzle.name.trim().toLowerCase() === wantedName)
      : undefined;
  const match = byLink ?? byName;
  if (!match) return null;
  return (
    <output className="bg-warning-soft text-warning-soft-foreground block px-3 py-2 text-sm">
      <ParaglideMessage
        message={byLink ? m.ca_add_puzzle_already_by_link : m.ca_add_puzzle_already_by_name}
        inputs={{name: match.puzzle.name, round: match.round.name}}
        markup={{
          link: ({children}) => (
            <Link
              to="/$workspaceSlug/puzzles/$puzzleId"
              params={{workspaceSlug, puzzleId: match.puzzle.id}}
              onClick={onOpen}
              className="font-medium underline">
              {children}
            </Link>
          ),
        }}
      />
    </output>
  );
}

export function AddNewPuzzleDialog({
  workspaceSlug,
  children,
  open,
  setOpen,
  roundId,
  parentPuzzleId,
}: {
  workspaceSlug: string;
  children?: React.ReactElement;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** Where it goes to start with: a round (unassigned) or a meta; the dialog can change it. */
  roundId?: string;
  parentPuzzleId?: string;
}) {
  const workspace = useWorkspace();
  const mutation = useMutation({
    ...workspaceMutations.puzzles.create(),
    // On the mutation (not the `mutate` call) so it fires for every puzzle added, even if the
    // dialog was used again before the server answered.
    onSuccess: puzzle => showPuzzleAddedToast(workspaceSlug, puzzle),
    onError: error => {
      // A teammate added it first (the server keeps one puzzle per link): point to theirs.
      const duplicate =
        error instanceof ORPCError && error.code === "CONFLICT"
          ? duplicateSchema.safeParse(error.data).data
          : undefined;
      if (duplicate?.puzzleId) {
        showAlreadyAddedToast(workspaceSlug, {id: duplicate.puzzleId, name: duplicate.name});
        return;
      }
      toast.error(m.ca_add_puzzle_error(), {
        description: errorMessage(error, m.ca_common_try_again()),
      });
    },
  });
  const form = useAppForm({
    defaultValues: {
      // From the toolbar (no round given): the newest round, where new puzzles usually go, even if
      // the team has moved it up the board.
      placement: parentPuzzleId ?? roundId ?? newest(workspace.rounds)?.id ?? "",
      name: "",
      tags: [] as string[],
      link: "",
    },
    onSubmit: ({value: {placement, ...value}}) => {
      mutation.mutate({
        type: "puzzle",
        ...value,
        // A puzzle goes either under a meta puzzle or straight into a round.
        ...(isRoundPlacement(workspace.rounds, placement)
          ? {roundId: placement}
          : {parentPuzzleId: placement}),
        id: newId(),
        workspaceSlug,
      });
      form.reset();
      setOpen(false);
    },
  });
  return (
    <ControlledModal isOpen={open} onOpenChange={setOpen} trigger={children}>
      <Modal.Container>
        <Modal.Dialog>
          <IconTooltip label={m.ca_common_close()}>
            <Modal.CloseTrigger />
          </IconTooltip>
          <Modal.Header>
            <Modal.Heading>{m.ca_add_puzzle_title()}</Modal.Heading>
          </Modal.Header>
          <form.AppForm>
            <Modal.Body>
              <form.Form>
                <form.AppField
                  name="name"
                  validators={{onSubmit: z.string().trim().min(1, m.ca_add_puzzle_name_required())}}
                  children={field => (
                    <field.TextField
                      variant="secondary"
                      label={m.ca_common_name()}
                      autoFocus
                      autoComplete="off"
                    />
                  )}
                />
                <form.AppField
                  name="placement"
                  children={field => (
                    <field.SelectField variant="secondary" label={m.ca_add_puzzle_goes_in()}>
                      <PlacementOptions rounds={workspace.rounds} />
                    </field.SelectField>
                  )}
                />
                <form.AppField
                  name="tags"
                  children={field => (
                    <field.ComboboxMultipleField
                      variant="secondary"
                      label={m.ca_common_tags()}
                      items={workspace.tags ?? []}
                    />
                  )}
                />
                <form.AppField
                  name="link"
                  validators={{onSubmit: z.url(m.ca_common_url_error()).or(z.literal(""))}}
                  children={field => (
                    <field.TextField
                      variant="secondary"
                      label={m.ca_common_link()}
                      type="url"
                      autoComplete="off"
                      description={m.ca_add_puzzle_link_description()}
                    />
                  )}
                />
                <form.Subscribe selector={state => [state.values.name, state.values.link] as const}>
                  {([name, link]) => (
                    <AlreadyOnBoard
                      workspaceSlug={workspaceSlug}
                      name={name}
                      link={link}
                      onOpen={() => setOpen(false)}
                    />
                  )}
                </form.Subscribe>
                {/* Without Drive, every puzzle gets the built-in sheet and whiteboard. */}
                {!workspace.googleConnected && (
                  <p className="text-muted text-sm">{m.ca_add_puzzle_builtin_note()}</p>
                )}
              </form.Form>
            </Modal.Body>
            <Modal.Footer>
              <form.SubmitButton>{m.ca_add_puzzle_submit()}</form.SubmitButton>
            </Modal.Footer>
          </form.AppForm>
        </Modal.Dialog>
      </Modal.Container>
    </ControlledModal>
  );
}
