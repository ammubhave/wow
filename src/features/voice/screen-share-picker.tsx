import {RadioButtonGroup} from "@heroui-pro/react";
import {Button, Description, Label, Popover} from "@heroui/react";
import {MonitorUpIcon} from "lucide-react";
import {type ReactNode, useState} from "react";

import {m} from "@/paraglide/messages";

import {megabits, SCREEN_PRESETS, SCREEN_QUALITIES, type ScreenQuality} from "./video-quality";
import {useVoice} from "./voice-provider";

const TITLES: Record<ScreenQuality, () => string> = {
  text: m.core_voice_screen_quality_text,
  smooth: m.core_voice_screen_quality_smooth,
  high: m.core_voice_screen_quality_high,
};
const DETAILS: Record<ScreenQuality, () => string> = {
  text: m.core_voice_screen_quality_text_detail,
  smooth: m.core_voice_screen_quality_smooth_detail,
  high: m.core_voice_screen_quality_high_detail,
};

/**
 * Starting a screen share: asks how first (sharp text, or smooth motion at more bandwidth),
 * remembering the answer for next time. `children` is the share button, which opens it.
 */
export function ScreenSharePicker({children}: {children: ReactNode}) {
  const voice = useVoice();
  const engine = voice.engine;
  const [isOpen, setIsOpen] = useState(false);
  if (!engine) return children;
  return (
    <Popover isOpen={isOpen} onOpenChange={setIsOpen}>
      {children}
      <Popover.Content placement="top" className="w-[min(20rem,calc(100vw-2rem))]">
        <Popover.Dialog aria-label={m.core_voice_share_screen()} className="p-3">
          <QualityPicker
            initial={engine.screenQuality$.value}
            onShare={quality => {
              engine.setScreenQuality(quality);
              setIsOpen(false);
              // Still inside the click: the browser only offers its screen picker from one.
              voice.toggleScreen();
            }}
          />
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

function QualityPicker({
  initial,
  onShare,
}: {
  initial: ScreenQuality;
  onShare: (quality: ScreenQuality) => void;
}) {
  const [quality, setQuality] = useState(initial);
  const preset = SCREEN_PRESETS[quality];
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm font-medium">{m.core_voice_screen_quality_title()}</p>
      <RadioButtonGroup
        aria-label={m.core_voice_screen_quality_title()}
        variant="secondary"
        value={quality}
        onChange={value => setQuality(SCREEN_QUALITIES.find(q => q === value) ?? "text")}>
        {SCREEN_QUALITIES.map(option => (
          <RadioButtonGroup.Item key={option} value={option}>
            <RadioButtonGroup.Indicator />
            <RadioButtonGroup.ItemContent>
              <div className="flex flex-col gap-0.5 pe-6">
                <Label>{TITLES[option]()}</Label>
                <Description>{DETAILS[option]()}</Description>
              </div>
            </RadioButtonGroup.ItemContent>
          </RadioButtonGroup.Item>
        ))}
      </RadioButtonGroup>
      {quality !== "text" && (
        <p className="text-warning text-xs">
          {m.core_voice_screen_quality_cost({mbps: megabits(preset)})}
        </p>
      )}
      <Button size="sm" variant="primary" onPress={() => onShare(quality)}>
        <MonitorUpIcon />
        {m.core_voice_share()}
      </Button>
    </div>
  );
}
