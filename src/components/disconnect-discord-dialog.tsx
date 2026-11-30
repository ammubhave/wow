import {AlertDialog, Button} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";
import {useState} from "react";
import {toast} from "sonner";

import {IconTooltip} from "@/components/icon-button";
import {orpc} from "@/lib/orpc";

import {ControlledAlertDialog} from "./controlled-dialog";

export function DisconnectDiscordDialog({
  workspaceSlug,
  children,
}: {
  workspaceSlug: string;
  children?: React.ReactElement;
}) {
  const mutation = useMutation(orpc.workspaces.discord.disconnect.mutationOptions());
  const [open, setOpen] = useState<boolean>(false);
  return (
    <ControlledAlertDialog isOpen={open} onOpenChange={setOpen} trigger={children}>
      <AlertDialog.Container size="sm">
        <AlertDialog.Dialog>
          <IconTooltip label="Close">
            <AlertDialog.CloseTrigger />
          </IconTooltip>
          <AlertDialog.Header>
            <AlertDialog.Icon status="danger" />
            <AlertDialog.Heading>Disconnect Discord?</AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Body>
            <p>
              This disconnects Discord from the workspace and deletes all its voice channels. You
              cannot undo this.
            </p>
          </AlertDialog.Body>
          <AlertDialog.Footer>
            <Button slot="close" variant="tertiary">
              Cancel
            </Button>
            <Button
              variant="danger"
              isPending={mutation.isPending}
              onPress={() => {
                toast.promise(
                  mutation.mutateAsync(
                    {workspaceSlug},
                    {
                      onSuccess: () => {
                        setOpen(false);
                      },
                    }
                  ),
                  {
                    loading: "Disconnecting Discord…",
                    success: "Discord disconnected.",
                    error: "Could not disconnect Discord. Try again.",
                  }
                );
              }}>
              Disconnect
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </ControlledAlertDialog>
  );
}
