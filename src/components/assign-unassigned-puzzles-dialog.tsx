import {ListBox, Modal} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";

import {IconTooltip} from "@/components/icon-button";
import {useWorkspace} from "@/hooks/use-workspace";
import {workspaceMutations} from "@/lib/workspace-mutations";
import {m} from "@/paraglide/messages";

import {ControlledModal} from "./controlled-dialog";
import {useAppForm} from "./form";

export function AssignUnassignedPuzzlesDialog({
  workspaceSlug,
  roundId,
  children,
  open,
  setOpen,
}: {
  workspaceSlug: string;
  roundId: string;
  children?: React.ReactElement;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const workspace = useWorkspace();
  const metas = workspace.rounds.find(round => round.id === roundId)?.metaPuzzles ?? [];
  const mutation = useMutation(workspaceMutations.rounds.assignUnassignedPuzzles());
  const form = useAppForm({
    defaultValues: {parentPuzzleId: metas[0]?.id ?? ""},
    onSubmit: ({value}) => {
      mutation.mutate({...value, workspaceSlug});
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
            <Modal.Heading>{m.ca_assign_unassigned_title()}</Modal.Heading>
          </Modal.Header>
          <form.AppForm>
            <Modal.Body>
              <form.Form>
                {metas.length === 0 ? (
                  <p className="text-muted text-sm">{m.ca_assign_unassigned_no_metas()}</p>
                ) : (
                  <form.AppField
                    name="parentPuzzleId"
                    children={field => (
                      <field.SelectField variant="secondary" label={m.ca_assign_unassigned_meta()}>
                        {metas.map(meta => (
                          <ListBox.Item key={meta.id} id={meta.id} textValue={meta.name}>
                            {meta.name}
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        ))}
                      </field.SelectField>
                    )}
                  />
                )}
              </form.Form>
            </Modal.Body>
            <Modal.Footer>
              {metas.length > 0 && (
                <form.SubmitButton>{m.ca_assign_unassigned_submit()}</form.SubmitButton>
              )}
            </Modal.Footer>
          </form.AppForm>
        </Modal.Dialog>
      </Modal.Container>
    </ControlledModal>
  );
}
