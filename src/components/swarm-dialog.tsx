import {Button, Checkbox, Label, Modal, TextArea, TextField} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";
import {useState} from "react";
import {toast} from "sonner";

import {IconTooltip} from "@/components/icon-button";
import {track} from "@/lib/analytics";
import {orpc} from "@/lib/orpc";
import {workspaceMutations} from "@/lib/workspace-mutations";
import {m} from "@/paraglide/messages";

import {ControlledModal} from "./controlled-dialog";

/**
 * Calling a swarm on a puzzle (owners only, #144): everyone gets a notification asking them to come
 * help, which stays up until dismissed and opens the puzzle. Optionally marks it "Needs eyes".
 */
export function SwarmDialog({
  workspaceSlug,
  puzzle,
  isOpen,
  onOpenChange,
}: {
  workspaceSlug: string;
  puzzle: {id: string; name: string; status: string | null};
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}) {
  const isSolved = puzzle.status === "solved" || puzzle.status === "backsolved";
  const [message, setMessage] = useState("");
  const [needsEyes, setNeedsEyes] = useState(!isSolved);
  const callSwarm = useMutation(orpc.puzzles.callSwarm.mutationOptions());
  const {mutate: updatePuzzle} = useMutation(workspaceMutations.puzzles.update());

  const send = () => {
    // The box starts ticked, and hides once the puzzle is solved (say, by a teammate while this
    // was open): then it stays solved rather than going back to "Needs eyes".
    const markNeedsEyes = needsEyes && !isSolved && puzzle.status !== "needs_eyes";
    callSwarm.mutate(
      {workspaceSlug, id: puzzle.id, message},
      {
        onSuccess: () => {
          if (markNeedsEyes) {
            updatePuzzle({workspaceSlug, id: puzzle.id, status: "needs_eyes"});
          }
          track("swarm_called", {needsEyes: markNeedsEyes, hasMessage: message.trim() !== ""});
          toast.success(m.cn_swarm_called_toast({name: puzzle.name}));
          setMessage("");
          onOpenChange(false);
        },
        onError: () => toast.error(m.cn_swarm_error()),
      }
    );
  };

  return (
    <ControlledModal isOpen={isOpen} onOpenChange={onOpenChange}>
      <Modal.Container>
        <Modal.Dialog>
          <IconTooltip label={m.cn_common_close()}>
            <Modal.CloseTrigger />
          </IconTooltip>
          <Modal.Header>
            <Modal.Heading>{m.cn_swarm_heading({name: puzzle.name})}</Modal.Heading>
            <p className="text-muted text-sm">{m.cn_swarm_description()}</p>
          </Modal.Header>
          <Modal.Body className="flex flex-col gap-4">
            <TextField variant="secondary" value={message} onChange={setMessage} maxLength={500}>
              <Label>{m.cn_swarm_message_label()}</Label>
              <TextArea placeholder={m.cn_swarm_message_placeholder()} rows={3} />
            </TextField>
            <p className="text-muted text-xs">{m.cn_swarm_notes_hint()}</p>
            {!isSolved && (
              <Checkbox variant="secondary" isSelected={needsEyes} onChange={setNeedsEyes}>
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  {m.cn_swarm_set_needs_eyes()}
                </Checkbox.Content>
              </Checkbox>
            )}
          </Modal.Body>
          <Modal.Footer>
            <Button variant="tertiary" onPress={() => onOpenChange(false)}>
              {m.cn_common_cancel()}
            </Button>
            <Button onPress={send} isPending={callSwarm.isPending}>
              {m.cn_swarm_submit()}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </ControlledModal>
  );
}
