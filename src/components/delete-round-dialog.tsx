import {AlertDialog, Button} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";

import {IconTooltip} from "@/components/icon-button";
import {workspaceMutations} from "@/lib/workspace-mutations";
import {m} from "@/paraglide/messages";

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
          <IconTooltip label={m.ca_common_close()}>
            <AlertDialog.CloseTrigger />
          </IconTooltip>
          <AlertDialog.Header>
            <AlertDialog.Icon status="danger" />
            <AlertDialog.Heading>
              {m.ca_delete_round_heading({name: roundName})}
            </AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Body>
            <p>
              {puzzleCount === 0
                ? m.ca_delete_round_body_empty()
                : m.ca_delete_round_body({count: puzzleCount})}
            </p>
          </AlertDialog.Body>
          <AlertDialog.Footer>
            <Button slot="close" variant="tertiary">
              {m.ca_common_cancel()}
            </Button>
            <Button
              variant="danger"
              onPress={() => {
                mutation.mutate({workspaceSlug, id: roundId});
                setOpen(false);
              }}>
              {m.ca_delete_round_confirm()}
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </ControlledAlertDialog>
  );
}
