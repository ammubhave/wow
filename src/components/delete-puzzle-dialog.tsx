import {AlertDialog, Button} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";

import {IconTooltip} from "@/components/icon-button";
import {workspaceMutations} from "@/lib/workspace-mutations";
import {m} from "@/paraglide/messages";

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
          <IconTooltip label={m.ca_common_close()}>
            <AlertDialog.CloseTrigger />
          </IconTooltip>
          <AlertDialog.Header>
            <AlertDialog.Icon status="danger" />
            <AlertDialog.Heading>
              {m.ca_delete_puzzle_heading({name: puzzleName})}
            </AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Body>
            <p>{isMetaPuzzle ? m.ca_delete_puzzle_body_meta() : m.ca_delete_puzzle_body()}</p>
          </AlertDialog.Body>
          <AlertDialog.Footer>
            <Button slot="close" variant="tertiary">
              {m.ca_common_cancel()}
            </Button>
            <Button
              variant="danger"
              onPress={() => {
                mutation.mutate({workspaceSlug, id: puzzleId});
                setOpen(false);
                onDeleted?.();
              }}>
              {isMetaPuzzle ? m.ca_delete_puzzle_confirm_meta() : m.ca_delete_puzzle_confirm()}
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </ControlledAlertDialog>
  );
}
