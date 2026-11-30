import {Modal} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";
import {z} from "zod";

import {IconTooltip} from "@/components/icon-button";
import {newId, workspaceMutations} from "@/lib/workspace-mutations";
import {m} from "@/paraglide/messages";

import {ControlledModal} from "./controlled-dialog";
import {useAppForm} from "./form";

export function AddNewRoundDialog({
  workspaceSlug,
  children,
  open,
  setOpen,
}: {
  workspaceSlug: string;
  children?: React.ReactElement;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const mutation = useMutation(workspaceMutations.rounds.create());
  const form = useAppForm({
    defaultValues: {name: ""},
    onSubmit: ({value}) => {
      mutation.mutate({...value, id: newId(), workspaceSlug});
      form.reset();
      setOpen(false);
    },
  });

  return (
    <ControlledModal isOpen={open} onOpenChange={setOpen} trigger={children}>
      <Modal.Container>
        <Modal.Dialog aria-describedby={undefined}>
          <IconTooltip label={m.ca_common_close()}>
            <Modal.CloseTrigger />
          </IconTooltip>
          <Modal.Header>
            <Modal.Heading>{m.ca_add_round_title()}</Modal.Heading>
          </Modal.Header>
          <form.AppForm>
            <Modal.Body>
              <form.Form>
                <form.AppField
                  name="name"
                  validators={{onSubmit: z.string().trim().min(1, m.ca_add_round_name_required())}}
                  children={field => (
                    <field.TextField
                      variant="secondary"
                      label={m.ca_common_name()}
                      autoFocus
                      autoComplete="off"
                    />
                  )}
                />
              </form.Form>
            </Modal.Body>
            <Modal.Footer>
              <form.SubmitButton>{m.ca_add_round_submit()}</form.SubmitButton>
            </Modal.Footer>
          </form.AppForm>
        </Modal.Dialog>
      </Modal.Container>
    </ControlledModal>
  );
}
