import {Modal} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";
import {z} from "zod";

import {IconTooltip} from "@/components/icon-button";
import {useWorkspace} from "@/hooks/use-workspace";
import {newId, workspaceMutations} from "@/lib/workspace-mutations";
import {m} from "@/paraglide/messages";

import {ControlledModal} from "./controlled-dialog";
import {useAppForm} from "./form";

export function AddNewMetaPuzzleDialog({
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
  const mutation = useMutation(workspaceMutations.puzzles.create());
  const form = useAppForm({
    defaultValues: {name: "", assignUnassignedPuzzles: true, tags: [] as string[], link: ""},
    onSubmit: ({value}) => {
      mutation.mutate({workspaceSlug, type: "meta-puzzle", ...value, id: newId(), roundId});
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
            <Modal.Heading>{m.ca_add_meta_title()}</Modal.Heading>
          </Modal.Header>
          <form.AppForm>
            <Modal.Body>
              <form.Form>
                <form.AppField
                  name="name"
                  validators={{onSubmit: z.string().trim().min(1, m.ca_add_meta_name_required())}}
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
                  name="tags"
                  children={field => (
                    <field.ComboboxMultipleField
                      variant="secondary"
                      label={m.ca_common_tags()}
                      items={workspace.tags}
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
                      description={m.ca_add_meta_link_description()}
                    />
                  )}
                />
                <form.AppField
                  name="assignUnassignedPuzzles"
                  validators={{onSubmit: z.boolean()}}
                  children={field => (
                    <field.CheckboxField
                      variant="secondary"
                      label={m.ca_add_meta_assign_unassigned()}
                    />
                  )}
                />
              </form.Form>
            </Modal.Body>
            <Modal.Footer>
              <form.SubmitButton>{m.ca_add_meta_submit()}</form.SubmitButton>
            </Modal.Footer>
          </form.AppForm>
        </Modal.Dialog>
      </Modal.Container>
    </ControlledModal>
  );
}
