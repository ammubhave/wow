import {
  Button,
  Input,
  Label,
  ListBox,
  Modal,
  Popover,
  Select,
  Spinner,
  Switch,
  TextField,
} from "@heroui/react";
import {EmojiPicker, type EmojiPickerListComponents} from "frimousse";
import {useState} from "react";

import {IconTooltip} from "@/components/icon-button";
import {intlLocale} from "@/lib/direction";
import {isComposing} from "@/lib/ime";
import {
  CLEAR_AFTER,
  type ClearAfter,
  clearTime,
  STATUS_PRESETS,
  useMyStatus,
} from "@/lib/my-status";
import {m} from "@/paraglide/messages";

import {ControlledModal} from "./controlled-dialog";

// The emoji picker's parts (module-level: stable component identities), as in reactions.tsx.
const PICKER_PARTS: Partial<EmojiPickerListComponents> = {
  CategoryHeader: ({category, ...props}) => (
    <div {...props} className="bg-overlay text-muted px-1 py-1 text-xs">
      {category.label}
    </div>
  ),
  Emoji: ({emoji, ...props}) => (
    <button
      {...props}
      className="data-[active]:bg-default flex size-8 items-center justify-center text-lg">
      {emoji.emoji}
    </button>
  ),
};

const DEFAULT_EMOJI = "💬";

/** The "clear after" choice that keeps the status's current end time. */
const KEEP = "keep";

/** When a status ends: its time, with the day when that's not today. */
function endTime(until: number) {
  const sameDay = new Date(until).toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat(intlLocale(), {
    ...(sameDay ? {} : {weekday: "short"}),
    hour: "numeric",
    minute: "2-digit",
  }).format(until);
}

/**
 * Setting your status, like Slack: an emoji and a message (or a ready-made one), whether to show
 * you as away, and when it clears itself. Kept in this browser; the team sees it through presence.
 */
export function StatusDialog({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}) {
  const [current, setStatus] = useMyStatus();
  return (
    <ControlledModal isOpen={isOpen} onOpenChange={onOpenChange}>
      <Modal.Container>
        <Modal.Dialog>
          <IconTooltip label={m.cn_common_close()}>
            <Modal.CloseTrigger />
          </IconTooltip>
          <Modal.Header>
            <Modal.Heading>{m.cn_status_heading()}</Modal.Heading>
          </Modal.Header>
          {/* Keyed by opening, so it starts from your current status each time. */}
          {isOpen && (
            <StatusForm
              initial={current}
              onSave={status => {
                setStatus(status);
                onOpenChange(false);
              }}
              onCancel={() => onOpenChange(false)}
            />
          )}
        </Modal.Dialog>
      </Modal.Container>
    </ControlledModal>
  );
}

function StatusForm({
  initial,
  onSave,
  onCancel,
}: {
  initial: ReturnType<typeof useMyStatus>[0];
  onSave: (status: ReturnType<typeof useMyStatus>[0]) => void;
  onCancel: () => void;
}) {
  const [emoji, setEmoji] = useState(initial?.emoji ?? "");
  const [text, setText] = useState(initial?.text ?? "");
  const [away, setAway] = useState(initial?.away ?? false);
  // A status that clears itself keeps its end time unless you pick another: re-saving it (say, to
  // fix a typo) shouldn't make it last forever.
  const [clearAfter, setClearAfter] = useState<ClearAfter | typeof KEEP>(
    initial?.until ? KEEP : "never"
  );
  const clearOptions: {id: ClearAfter | typeof KEEP; label: string}[] = [
    ...(initial?.until
      ? [{id: KEEP, label: m.ca_status_clear_keep({time: endTime(initial.until)})} as const]
      : []),
    ...CLEAR_AFTER,
  ];
  const [pickerOpen, setPickerOpen] = useState(false);
  const isEmpty = !emoji && !text.trim();

  const save = () =>
    onSave(
      isEmpty
        ? null
        : {
            emoji: emoji || DEFAULT_EMOJI,
            text: text.trim(),
            away,
            until: clearAfter === KEEP ? (initial?.until ?? null) : clearTime(clearAfter),
          }
    );

  return (
    <>
      <Modal.Body className="flex flex-col gap-4">
        <div className="flex items-end gap-2">
          <Popover isOpen={pickerOpen} onOpenChange={setPickerOpen}>
            <Button
              isIconOnly
              variant="secondary"
              aria-label={
                emoji ? m.cn_status_emoji_change_aria({emoji}) : m.cn_status_choose_emoji()
              }
              className="text-lg">
              {emoji || <span className="text-muted">{DEFAULT_EMOJI}</span>}
            </Button>
            <Popover.Content placement="bottom start">
              <Popover.Dialog aria-label={m.cn_status_choose_emoji()} className="w-72 p-1">
                <EmojiPicker.Root
                  className="flex h-72 flex-col"
                  columns={8}
                  onEmojiSelect={({emoji: picked}) => {
                    setEmoji(picked);
                    setPickerOpen(false);
                  }}>
                  <EmojiPicker.Search
                    aria-label={m.cn_reactions_search_aria()}
                    placeholder={m.cn_reactions_search_placeholder()}
                    className="bg-default mb-1 px-2 py-1 text-sm outline-none"
                    autoFocus
                  />
                  <EmojiPicker.Viewport className="relative flex-1">
                    <EmojiPicker.Loading className="text-muted flex h-full items-center justify-center">
                      <Spinner size="sm" />
                    </EmojiPicker.Loading>
                    <EmojiPicker.Empty className="text-muted p-4 text-center text-sm">
                      {m.cn_reactions_empty()}
                    </EmojiPicker.Empty>
                    <EmojiPicker.List components={PICKER_PARTS} />
                  </EmojiPicker.Viewport>
                </EmojiPicker.Root>
              </Popover.Dialog>
            </Popover.Content>
          </Popover>
          <TextField
            aria-label={m.cn_status_message_aria()}
            variant="secondary"
            className="flex-1"
            value={text}
            onChange={setText}
            maxLength={80}
            autoFocus>
            <Input
              placeholder={m.cn_status_message_placeholder()}
              onKeyDown={event => {
                if (event.key === "Enter" && !isComposing(event)) save();
              }}
            />
          </TextField>
        </div>

        {/* Ready-made statuses: one click fills in all of it. */}
        <div className="flex flex-col gap-1">
          {STATUS_PRESETS.map(preset => (
            <Button
              key={preset.text}
              variant="ghost"
              className="justify-start"
              onPress={() => {
                setEmoji(preset.emoji);
                setText(preset.text);
                setAway(preset.away);
                setClearAfter(preset.clearAfter);
              }}>
              <span className="text-base">{preset.emoji}</span>
              <span>{preset.text}</span>
              <span className="text-muted ms-auto text-xs">
                {CLEAR_AFTER.find(option => option.id === preset.clearAfter)?.label}
              </span>
            </Button>
          ))}
        </div>

        <Select
          variant="secondary"
          value={clearAfter}
          onChange={value => {
            const option = clearOptions.find(o => o.id === value);
            if (option) setClearAfter(option.id);
          }}>
          <Label>{m.cn_status_clear_after()}</Label>
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {clearOptions.map(option => (
                <ListBox.Item key={option.id} id={option.id} textValue={option.label}>
                  {option.label}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>

        <Switch isSelected={away} onChange={setAway}>
          <Switch.Content>
            <Switch.Control>
              <Switch.Thumb />
            </Switch.Control>
            <span className="text-sm">{m.cn_status_show_away()}</span>
          </Switch.Content>
        </Switch>
      </Modal.Body>
      <Modal.Footer>
        {initial && (
          <Button variant="ghost" className="me-auto" onPress={() => onSave(null)}>
            {m.cn_status_clear()}
          </Button>
        )}
        <Button variant="tertiary" onPress={onCancel}>
          {m.cn_common_cancel()}
        </Button>
        <Button onPress={save}>{m.cn_common_save()}</Button>
      </Modal.Footer>
    </>
  );
}
