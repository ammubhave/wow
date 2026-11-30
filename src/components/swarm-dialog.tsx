import {Button, Checkbox, Label, Modal, TextArea, TextField} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";
import {useState} from "react";
import {toast} from "sonner";

import {IconTooltip} from "@/components/icon-button";
import {track} from "@/lib/analytics";
import {orpc} from "@/lib/orpc";
import {workspaceMutations} from "@/lib/workspace-mutations";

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

  const send = () =>
    callSwarm.mutate(
      {workspaceSlug, id: puzzle.id, message},
      {
        onSuccess: () => {
          if (needsEyes && puzzle.status !== "needs_eyes") {
            updatePuzzle({workspaceSlug, id: puzzle.id, status: "needs_eyes"});
          }
          track("swarm_called", {needsEyes, hasMessage: message.trim() !== ""});
          toast.success(`Swarm called on ${puzzle.name}`);
          setMessage("");
          onOpenChange(false);
        },
        onError: () => toast.error("Could not call the swarm. Try again."),
      }
    );

  return (
    <ControlledModal isOpen={isOpen} onOpenChange={onOpenChange}>
      <Modal.Container>
        <Modal.Dialog>
          <IconTooltip label="Close">
            <Modal.CloseTrigger />
          </IconTooltip>
          <Modal.Header>
            <Modal.Heading>Call a swarm on {puzzle.name}</Modal.Heading>
            <p className="text-muted text-sm">
              All members get a notification that asks them to help. It stays until they dismiss it.
            </p>
          </Modal.Header>
          <Modal.Body className="flex flex-col gap-4">
            <TextField variant="secondary" value={message} onChange={setMessage} maxLength={500}>
              <Label>Message</Label>
              <TextArea
                placeholder="What do we need? For example: extraction is close, we need fresh eyes."
                rows={3}
              />
            </TextField>
            <p className="text-muted text-xs">
              Write what the team knows so far in the notes first, so new people can start fast.
            </p>
            {!isSolved && (
              <Checkbox variant="secondary" isSelected={needsEyes} onChange={setNeedsEyes}>
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  Set the status to Needs eyes
                </Checkbox.Content>
              </Checkbox>
            )}
          </Modal.Body>
          <Modal.Footer>
            <Button variant="tertiary" onPress={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button onPress={send} isPending={callSwarm.isPending}>
              Call the swarm
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </ControlledModal>
  );
}
