import {Button, Label, ListBox, Select, Separator, Switch} from "@heroui/react";
import {useMutation, useQuery} from "@tanstack/react-query";
import {useParams} from "@tanstack/react-router";
import {PhoneOffIcon} from "lucide-react";
import {toast} from "sonner";

import {useWorkspace} from "@/hooks/use-workspace";
import {errorMessage} from "@/lib/errors";
import {orpc} from "@/lib/orpc";
import {m} from "@/paraglide/messages";
import {VOICE_LOBBY, type VoiceParticipant} from "@/server/voice";

import {useVoice} from "./voice-provider";

/**
 * Whether you can moderate calls: you own the workspace (see voice-moderation.ts on the server,
 * which checks it again for every action). Not suspending: the extension's sidebar doesn't load
 * it up front, and nobody needs it before opening someone's menu.
 */
export function useCanModerateVoice() {
  const {workspaceSlug} = useParams({from: "/_workspace/$workspaceSlug"});
  const member = useQuery(orpc.workspaces.members.get.queryOptions({input: {workspaceSlug}})).data;
  return member?.role === "owner";
}

const onError = (error: unknown) =>
  toast.error(errorMessage(error, m.core_voice_moderation_failed()));

/**
 * An owner's actions on someone in a call (as in Discord): mute or deafen them for everyone until
 * lifted, move them to another call, or take them out of theirs. Shown in their menu (see
 * ParticipantVolume), under the volume when you're in their call too.
 */
export function VoiceModerationItems({
  room,
  participant,
  onDone,
}: {
  /** The call they're in. */
  room: string;
  participant: VoiceParticipant;
  /** Closes the menu, once they've left this call. */
  onDone: () => void;
}) {
  const {workspaceSlug} = useParams({from: "/_workspace/$workspaceSlug"});
  const {rounds} = useWorkspace();
  const voice = useVoice();
  const {user} = participant;
  const setMuted = useMutation(orpc.workspaces.voice.setMuted.mutationOptions({onError}));
  const move = useMutation(orpc.workspaces.voice.move.mutationOptions({onError}));
  const disconnect = useMutation(orpc.workspaces.voice.disconnect.mutationOptions({onError}));
  const serverMuted = Boolean(participant.serverMuted);
  const serverDeafened = Boolean(participant.serverDeafened);

  // Where they can go: the lobby, then puzzles with a call going on, then the rest.
  const busy = new Set(Object.keys(voice.rooms));
  const puzzles = rounds
    .flatMap(round => round.puzzles)
    .filter(puzzle => puzzle.id !== room)
    .toSorted((a, b) => Number(busy.has(b.id)) - Number(busy.has(a.id)));
  const destinations = [
    ...(room === VOICE_LOBBY ? [] : [{id: VOICE_LOBBY, name: m.core_voice_room_lobby()}]),
    ...puzzles.map(puzzle => ({id: puzzle.id, name: puzzle.name})),
  ];

  return (
    <>
      <Separator />
      <h3 className="text-muted text-xs font-semibold">{m.core_voice_moderation()}</h3>
      <Switch
        isSelected={serverMuted}
        isDisabled={setMuted.isPending}
        onChange={muted =>
          setMuted.mutate({workspaceSlug, userId: user.id, muted, deafened: false})
        }>
        <Switch.Content>
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
          <span className="text-sm">{m.core_voice_server_mute()}</span>
        </Switch.Content>
      </Switch>
      <Switch
        isSelected={serverDeafened}
        isDisabled={setMuted.isPending}
        onChange={deafened =>
          // Undeafening leaves them muted: lifting that is the switch above.
          setMuted.mutate({workspaceSlug, userId: user.id, muted: true, deafened})
        }>
        <Switch.Content>
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
          <span className="text-sm">{m.core_voice_server_deafen()}</span>
        </Switch.Content>
      </Switch>
      <Select
        variant="secondary"
        placeholder={m.core_voice_move_choose()}
        isDisabled={move.isPending}
        value={null}
        onChange={next => {
          if (typeof next !== "string") return;
          move.mutate({workspaceSlug, userId: user.id, room: next}, {onSuccess: onDone});
        }}>
        <Label>{m.core_voice_move_to()}</Label>
        <Select.Trigger>
          <Select.Value />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover>
          <ListBox>
            {destinations.map(destination => (
              <ListBox.Item key={destination.id} id={destination.id} textValue={destination.name}>
                {destination.name}
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>
      <Button
        size="sm"
        variant="danger"
        isDisabled={disconnect.isPending}
        onPress={() => disconnect.mutate({workspaceSlug, userId: user.id}, {onSuccess: onDone})}>
        <PhoneOffIcon />
        {m.core_voice_disconnect()}
      </Button>
    </>
  );
}
