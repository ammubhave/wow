import {AlertDialog, Button} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";
import {useState} from "react";
import {toast} from "sonner";

import {IconTooltip} from "@/components/icon-button";
import {orpc} from "@/lib/orpc";
import {m} from "@/paraglide/messages";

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
          <IconTooltip label={m.ca_common_close()}>
            <AlertDialog.CloseTrigger />
          </IconTooltip>
          <AlertDialog.Header>
            <AlertDialog.Icon status="danger" />
            <AlertDialog.Heading>{m.ca_disconnect_discord_heading()}</AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Body>
            <p>{m.ca_disconnect_discord_body()}</p>
          </AlertDialog.Body>
          <AlertDialog.Footer>
            <Button slot="close" variant="tertiary">
              {m.ca_common_cancel()}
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
                    loading: m.ca_disconnect_discord_loading(),
                    success: m.ca_disconnect_discord_success(),
                    error: m.ca_disconnect_discord_error(),
                  }
                );
              }}>
              {m.ca_common_disconnect()}
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </ControlledAlertDialog>
  );
}
