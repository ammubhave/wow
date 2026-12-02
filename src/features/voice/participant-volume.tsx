import {Button, Label, Popover, Slider, Switch} from "@heroui/react";
import {SlidersHorizontalIcon} from "lucide-react";
import type {ReactNode} from "react";

import {IconTooltip} from "@/components/icon-button";
import {m} from "@/paraglide/messages";
import type {VoiceUser} from "@/server/voice";

import {DEFAULT_USER_VOLUME, MAX_USER_VOLUME, useUserVolume} from "./voice-settings";

function VolumeSlider({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (percent: number) => void;
}) {
  return (
    <Slider
      minValue={0}
      maxValue={MAX_USER_VOLUME}
      step={5}
      value={value}
      onChange={next => {
        if (typeof next === "number") onChange(next);
      }}>
      <Label>{label}</Label>
      <Slider.Output>{`${value}%`}</Slider.Output>
      <Slider.Track>
        <Slider.Fill />
        <Slider.Thumb />
      </Slider.Track>
    </Slider>
  );
}

/**
 * A teammate's menu in a call. Their volume, just for you (as in Discord): their voice and their
 * screen's sound, each 0-200%, or muted altogether, kept in this browser by their user id (see
 * useUserVolume), when you're in their call too (`showVolume`). Then whatever else is passed
 * (an owner's moderation, see VoiceModerationItems). Opened from the button beside their name, or
 * by right-clicking it (`isOpen`).
 */
export function ParticipantVolume({
  user,
  isOpen,
  onOpenChange,
  showVolume = true,
  children,
}: {
  user: VoiceUser;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  showVolume?: boolean;
  children?: ReactNode;
}) {
  const [volume, update] = useUserVolume(user.id);
  const label = showVolume
    ? m.core_voice_volume_of({name: user.name})
    : m.core_voice_moderate_of({name: user.name});
  const isChanged =
    volume.voice !== DEFAULT_USER_VOLUME.voice ||
    volume.screen !== DEFAULT_USER_VOLUME.screen ||
    volume.muted !== DEFAULT_USER_VOLUME.muted;
  return (
    <Popover isOpen={isOpen} onOpenChange={onOpenChange}>
      <IconTooltip label={label}>
        <Button isIconOnly size="sm" variant="ghost" aria-label={label} className="size-6 min-w-6">
          <SlidersHorizontalIcon className="size-3" />
        </Button>
      </IconTooltip>
      <Popover.Content placement="bottom" className="w-64">
        <Popover.Dialog aria-label={label} className="flex flex-col gap-4 p-3">
          <h2 className="truncate text-sm font-semibold">{user.name}</h2>
          {showVolume && (
            <>
              <VolumeSlider
                label={m.core_voice_volume_voice()}
                value={volume.voice}
                onChange={voice => update({voice})}
              />
              <VolumeSlider
                label={m.core_voice_volume_screen()}
                value={volume.screen}
                onChange={screen => update({screen})}
              />
              <Switch isSelected={volume.muted} onChange={muted => update({muted})}>
                <Switch.Content>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                  <span className="text-sm">{m.core_voice_volume_mute()}</span>
                </Switch.Content>
              </Switch>
              {isChanged && (
                <Button size="sm" variant="ghost" onPress={() => update(DEFAULT_USER_VOLUME)}>
                  {m.core_voice_volume_reset()}
                </Button>
              )}
            </>
          )}
          {children}
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

/** Right-clicking `children` (a teammate's chip) opens their volume, as in Discord. */
export function OnContextMenu({onOpen, children}: {onOpen: () => void; children: ReactNode}) {
  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- a shortcut: the button beside it does the same.
    <span
      className="contents"
      onContextMenu={event => {
        event.preventDefault();
        onOpen();
      }}>
      {children}
    </span>
  );
}
