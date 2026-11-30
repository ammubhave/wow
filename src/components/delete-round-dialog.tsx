import {AlertDialog, Button} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";

import {IconTooltip} from "@/components/icon-button";
import {workspaceMutations} from "@/lib/workspace-mutations";

import {ControlledAlertDialog} from "./controlled-dialog";

export function DeleteRoundDialog({
  workspaceSlug,
  roundId,
  roundName,
  puzzleCount,
  children,
  open,
  setOpen,
}: {
  workspaceSlug: string;
  roundId: string;
  roundName: string;
  puzzleCount: number;
  children?: React.ReactElement;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const mutation = useMutation(workspaceMutations.rounds.delete());
  return (
    <ControlledAlertDialog isOpen={open} onOpenChange={setOpen} trigger={children}>
      <AlertDialog.Container size="sm">
        <AlertDialog.Dialog>
          <IconTooltip label="Close">
            <AlertDialog.CloseTrigger />
          </IconTooltip>
          <AlertDialog.Header>
            <AlertDialog.Icon status="danger" />
            <AlertDialog.Heading>Delete {roundName}?</AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Body>
            <p>
              {puzzleCount === 0
                ? "You cannot undo this."
                : `This also removes ${puzzleCount === 1 ? "its puzzle" : `its ${puzzleCount} puzzles`} from the board. You cannot undo this.`}
            </p>
          </AlertDialog.Body>
          <AlertDialog.Footer>
            <Button slot="close" variant="tertiary">
              Cancel
            </Button>
            <Button
              variant="danger"
              onPress={() => {
                mutation.mutate({workspaceSlug, id: roundId});
                setOpen(false);
              }}>
              Delete round
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </ControlledAlertDialog>
  );
}
