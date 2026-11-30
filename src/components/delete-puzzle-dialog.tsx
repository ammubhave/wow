import {AlertDialog, Button} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";

import {IconTooltip} from "@/components/icon-button";
import {workspaceMutations} from "@/lib/workspace-mutations";

import {ControlledAlertDialog} from "./controlled-dialog";

export function DeletePuzzleDialog({
  workspaceSlug,
  puzzleId,
  puzzleName,
  isMetaPuzzle,
  onDeleted,
  children,
  open,
  setOpen,
}: {
  workspaceSlug: string;
  puzzleId: string;
  puzzleName: string;
  isMetaPuzzle: boolean;
  /** After it's deleted (optimistically): e.g. leave the puzzle's own page. */
  onDeleted?: () => void;
  children?: React.ReactElement;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const mutation = useMutation(workspaceMutations.puzzles.delete());
  return (
    <ControlledAlertDialog isOpen={open} onOpenChange={setOpen} trigger={children}>
      <AlertDialog.Container size="sm">
        <AlertDialog.Dialog>
          <IconTooltip label="Close">
            <AlertDialog.CloseTrigger />
          </IconTooltip>
          <AlertDialog.Header>
            <AlertDialog.Icon status="danger" />
            <AlertDialog.Heading>Delete {puzzleName}?</AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Body>
            <p>
              This deletes its sheet, whiteboard and chat for all members. You cannot undo this.
              {isMetaPuzzle && " Its feeders stay in the round as unassigned puzzles."}
            </p>
          </AlertDialog.Body>
          <AlertDialog.Footer>
            <Button slot="close" variant="tertiary">
              Cancel
            </Button>
            <Button
              variant="danger"
              onPress={() => {
                mutation.mutate({workspaceSlug, id: puzzleId});
                setOpen(false);
                onDeleted?.();
              }}>
              {isMetaPuzzle ? "Delete meta" : "Delete puzzle"}
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </ControlledAlertDialog>
  );
}
