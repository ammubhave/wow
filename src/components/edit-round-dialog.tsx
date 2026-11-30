import {Modal} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";
import {z} from "zod";

import {IconTooltip} from "@/components/icon-button";
import {workspaceMutations} from "@/lib/workspace-mutations";
import {m} from "@/paraglide/messages";

import {ControlledModal} from "./controlled-dialog";
import {useAppForm} from "./form";

export function EditRoundDialog({
  workspaceSlug,
  round,
  children,
  open,
  setOpen,
}: {
  workspaceSlug: string;
  round: {id: string; name: string};
  children?: React.ReactElement;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const mutation = useMutation(workspaceMutations.rounds.update());
  const form = useAppForm({
    defaultValues: {name: round.name},
    onSubmit: ({value}) => {
      mutation.mutate({workspaceSlug, id: round.id, ...value});
      // Untouched again, the form follows `round` (now showing this edit) from here on.
      form.reset();
      setOpen(false);
    },
  });

  return (
    <ControlledModal
      isOpen={open}
      onOpenChange={isOpen => {
        // Discard unsaved edits when the dialog is dismissed.
        if (!isOpen) form.reset();
        setOpen(isOpen);
      }}
      trigger={children}>
      <Modal.Container>
        <Modal.Dialog aria-describedby={undefined}>
          <IconTooltip label={m.ca_common_close()}>
            <Modal.CloseTrigger />
          </IconTooltip>
          <Modal.Header>
            <Modal.Heading>{m.ca_edit_round_title()}</Modal.Heading>
          </Modal.Header>
          <Modal.Body>
            <form.AppForm>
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
            </form.AppForm>
          </Modal.Body>
          <Modal.Footer>
            <form.AppForm>
              <form.SubmitButton>{m.ca_common_save()}</form.SubmitButton>
            </form.AppForm>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </ControlledModal>
  );
}
