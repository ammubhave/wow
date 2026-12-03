import {ListBox, Modal} from "@heroui/react";
import {useMutation, useQuery} from "@tanstack/react-query";
import {useRef, useState} from "react";
import {toast} from "sonner";
import {z} from "zod";

import {IconTooltip} from "@/components/icon-button";
import {useWorkspace} from "@/hooks/use-workspace";
import {orpc} from "@/lib/orpc";
import {m} from "@/paraglide/messages";

import {ControlledModal} from "./controlled-dialog";
import {useAppForm} from "./form";

export function MakeAccouncementDialog({
  workspaceSlug,
  children,
  open: openProp,
  onOpenChange,
}: {
  workspaceSlug: string;
  /** Its trigger button; leave out to open it from elsewhere with `open`. */
  children?: React.ReactElement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openProp ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  // Discord is offered only when the team chose it (Settings > Administration > Voice calls).
  const usesDiscord = useWorkspace().voiceTool === "discord";
  const discordTextChannels = useQuery(
    orpc.workspaces.discord.listTextChannels.queryOptions({
      input: {workspaceSlug},
      enabled: open && usesDiscord,
    })
  );
  const mutation = useMutation(orpc.workspaces.announce.mutationOptions());
  // One id per announcement, kept across tries: sending again after an error (the request may have
  // gone through anyway) doesn't notify everyone twice. A new one once it's sent, or edited.
  const requestId = useRef(crypto.randomUUID());
  const form = useAppForm({
    defaultValues: {message: "", channelId: ""},
    listeners: {
      onChange: () => {
        if (!mutation.isPending) requestId.current = crypto.randomUUID();
      },
    },
    onSubmit: ({value}) =>
      mutation
        .mutateAsync(
          {
            workspaceSlug,
            message: value.message,
            channelId: value.channelId.length > 0 ? value.channelId : null,
            requestId: requestId.current,
          },
          {
            onSuccess: ({discord}) => {
              requestId.current = crypto.randomUUID();
              form.reset();
              setOpen(false);
              // Everyone was notified; only the Discord post didn't go through (don't resend).
              if (discord === "failed") toast.warning(m.ca_announce_sent_not_discord());
              else toast.success(m.ca_announce_sent());
            },
          }
        )
        .catch(() => {
          toast.error(m.ca_announce_error());
        }),
  });

  return (
    <ControlledModal isOpen={open} onOpenChange={setOpen} trigger={children}>
      <Modal.Container>
        <Modal.Dialog>
          <IconTooltip label={m.ca_common_close()}>
            <Modal.CloseTrigger />
          </IconTooltip>
          <Modal.Header>
            <Modal.Heading>{m.ca_announce_title()}</Modal.Heading>
            <p className="text-muted text-sm">{m.ca_announce_description()}</p>
          </Modal.Header>
          <Modal.Body>
            <form.AppForm>
              <form.Form>
                <form.AppField
                  name="message"
                  validators={{
                    onSubmit: z.string().trim().min(1, m.ca_announce_message_required()),
                  }}
                  children={field => (
                    <field.TextareaField
                      variant="secondary"
                      label={m.ca_announce_message()}
                      autoFocus
                      autoComplete="off"
                    />
                  )}
                />
                {usesDiscord && discordTextChannels.isError && (
                  <p className="text-danger text-sm">{discordTextChannels.error.message}</p>
                )}
                {usesDiscord && discordTextChannels.data && (
                  <form.AppField
                    name="channelId"
                    children={field => {
                      const items = [
                        {value: "", label: m.ca_announce_no_discord()},
                        ...discordTextChannels.data!.map(c => ({
                          value: c.id,
                          label: `#${c.name ?? c.id}`,
                        })),
                      ];
                      return (
                        <field.SelectField
                          variant="secondary"
                          label={m.ca_announce_also_discord()}
                          items={items}>
                          {items.map(item => (
                            <ListBox.Item key={item.value} id={item.value} textValue={item.label}>
                              {item.label}
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                          ))}
                        </field.SelectField>
                      );
                    }}
                  />
                )}
              </form.Form>
            </form.AppForm>
          </Modal.Body>
          <Modal.Footer>
            <form.AppForm>
              <form.SubmitButton>{m.ca_announce_submit()}</form.SubmitButton>
            </form.AppForm>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </ControlledModal>
  );
}
