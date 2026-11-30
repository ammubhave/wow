import {Modal} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";
import {useState} from "react";
import {toast} from "sonner";
import {z} from "zod";

import {IconTooltip} from "@/components/icon-button";
import {orpc} from "@/lib/orpc";
import {m} from "@/paraglide/messages";

import {ControlledModal} from "./controlled-dialog";
import {useAppForm} from "./form";

export function AddNewExchangePuzzleDialog({
  huntId,
  children,
}: {
  huntId: string;
  children: React.ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const mutation = useMutation(orpc.exchange.puzzles.create.mutationOptions());
  const form = useAppForm({
    defaultValues: {title: ""},
    onSubmit: ({value}) =>
      mutation
        .mutateAsync(
          {...value, huntId},
          {
            onSuccess: () => {
              form.reset();
              setOpen(false);
            },
          }
        )
        .catch(() => {
          toast.error(m.pub_exchange_add_puzzle_failed());
        }),
  });

  return (
    <ControlledModal isOpen={open} onOpenChange={setOpen} trigger={children}>
      <Modal.Container>
        <Modal.Dialog aria-describedby={undefined}>
          <IconTooltip label={m.pub_common_close()}>
            <Modal.CloseTrigger />
          </IconTooltip>
          <Modal.Header>
            <Modal.Heading>{m.pub_exchange_add_puzzle_title()}</Modal.Heading>
          </Modal.Header>
          <form.AppForm>
            <Modal.Body>
              <form.Form>
                <form.AppField
                  name="title"
                  validators={{
                    onSubmit: z.string().trim().min(1, m.pub_exchange_add_puzzle_title_required()),
                  }}
                  children={field => (
                    <field.TextField
                      variant="secondary"
                      label={m.pub_exchange_add_puzzle_title_label()}
                      autoFocus
                      autoComplete="off"
                    />
                  )}
                />
              </form.Form>
            </Modal.Body>
            <Modal.Footer>
              <form.SubmitButton>{m.pub_common_save()}</form.SubmitButton>
            </Modal.Footer>
          </form.AppForm>
        </Modal.Dialog>
      </Modal.Container>
    </ControlledModal>
  );
}
