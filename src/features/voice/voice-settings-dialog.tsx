import {Button, Label, ListBox, Modal, Select, Slider, Switch} from "@heroui/react";
import {useCallback, useEffect, useRef, useState} from "react";
import {cn} from "tailwind-variants";

import {IconTooltip} from "@/components/icon-button";
import {m} from "@/paraglide/messages";

import {callAudioContext, canChooseOutput, setOutputDevice} from "./call-audio";
import {useCallSounds} from "./call-sounds";
import {watchVoice} from "./media";
import {MANUAL_THRESHOLD, VoiceGate} from "./voice-activity";
import {talkKeyLabel} from "./voice-keys";
import {
  type InputMode,
  micProcessing,
  useVoiceSettings,
  type VoiceSettings,
} from "./voice-settings";

const isMac = typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform);

/** The meter's range (dBFS): below its bottom is silence, as far as anyone hears. */
const METER_MIN_DB = -80;
const meterPercent = (db: number) =>
  Math.min(100, Math.max(0, ((db - METER_MIN_DB) / -METER_MIN_DB) * 100));

/** This browser's mics, speakers and cameras, kept current as they're plugged in and out. */
function useDevices() {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const refresh = useCallback(() => {
    void navigator.mediaDevices
      ?.enumerateDevices()
      .then(setDevices)
      .catch(() => {});
  }, []);
  useEffect(() => {
    refresh();
    navigator.mediaDevices?.addEventListener("devicechange", refresh);
    return () => navigator.mediaDevices?.removeEventListener("devicechange", refresh);
  }, [refresh]);
  return [devices, refresh] as const;
}

/** A saved device that's gone (unplugged) counts as the default, as the call itself does. */
const present = (devices: MediaDeviceInfo[], kind: MediaDeviceKind, id: string) =>
  devices.some(device => device.kind === kind && device.deviceId === id) ? id : "";

type Level = {levelDb: number; thresholdDb: number; open: boolean};

/**
 * The mic test: your mic (as the settings have it) played back to you on the chosen speakers, and
 * measured as a call would (the same voice gate), without joining anything or sending a thing.
 */
function useMicTest(isTesting: boolean, settings: VoiceSettings, devices: MediaDeviceInfo[]) {
  const [level, setLevel] = useState<Level | null>(null);
  const [failed, setFailed] = useState(false);
  const gateRef = useRef<VoiceGate | null>(null);
  const manualThreshold = settings.autoSensitivity ? null : settings.thresholdDb;
  const inputDevice = present(devices, "audioinput", settings.inputDevice);
  const {outputDevice} = settings;
  const {noiseSuppression, echoCancellation, autoGainControl} = micProcessing(settings);

  useEffect(() => {
    if (gateRef.current) gateRef.current.manualThresholdDb = manualThreshold;
  }, [manualThreshold]);

  useEffect(() => {
    if (!isTesting) {
      setLevel(null);
      return undefined;
    }
    setFailed(false);
    let stopped = false;
    let stopWatching: (() => void) | undefined;
    let frame = 0;
    let stream: MediaStream | undefined;
    const playback = new Audio();
    const context = callAudioContext();
    let source: MediaStreamAudioSourceNode | undefined;
    navigator.mediaDevices
      .getUserMedia({
        audio: {
          deviceId: inputDevice ? {exact: inputDevice} : undefined,
          noiseSuppression,
          echoCancellation,
          autoGainControl,
        },
      })
      .then(opened => {
        stream = opened;
        if (stopped) {
          for (const track of opened.getTracks()) track.stop();
          return;
        }
        const [track] = opened.getAudioTracks();
        if (!track) return;
        const gate = new VoiceGate();
        gate.manualThresholdDb = manualThreshold;
        gateRef.current = gate;
        stopWatching = watchVoice(track, () => {}, gate);
        // Played back through the page's audio context, so it goes where the call would.
        const output = context.createMediaStreamDestination();
        source = context.createMediaStreamSource(opened);
        source.connect(output);
        playback.srcObject = output.stream;
        setOutputDevice(playback, outputDevice);
        void playback.play().catch(() => {});
        const tick = () => {
          setLevel({levelDb: gate.levelDb, thresholdDb: gate.thresholdDb, open: gate.open});
          frame = requestAnimationFrame(tick);
        };
        tick();
      })
      .catch(() => setFailed(true));
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      stopWatching?.();
      source?.disconnect();
      playback.srcObject = null;
      for (const track of stream?.getTracks() ?? []) track.stop();
      gateRef.current = null;
    };
    // The threshold changes without starting over (see above).
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [isTesting, inputDevice, outputDevice, noiseSuppression, echoCancellation, autoGainControl]);

  return {level, failed};
}

/** Your level as the call hears it, with the threshold marked: green while you'd be heard. */
function LevelMeter({
  level,
  manualThresholdDb,
}: {
  level: Level | null;
  manualThresholdDb: number | null;
}) {
  const thresholdDb = manualThresholdDb ?? level?.thresholdDb;
  return (
    <div
      className="bg-default relative h-2 w-full overflow-hidden rounded-full"
      role="meter"
      aria-label={m.core_voice_settings_level()}
      aria-valuemin={METER_MIN_DB}
      aria-valuemax={0}
      aria-valuenow={level ? Math.round(Math.max(level.levelDb, METER_MIN_DB)) : METER_MIN_DB}>
      <div
        className={cn(
          "absolute inset-y-0 start-0 transition-[width] duration-75",
          level?.open ? "bg-success" : "bg-warning"
        )}
        style={{width: `${level ? meterPercent(level.levelDb) : 0}%`}}
      />
      {thresholdDb !== undefined && (
        <div
          className="bg-foreground absolute inset-y-0 w-0.5"
          style={{insetInlineStart: `${meterPercent(thresholdDb)}%`}}
        />
      )}
    </div>
  );
}

function DeviceSelect({
  label,
  kind,
  value,
  devices,
  onChange,
}: {
  label: string;
  kind: MediaDeviceKind;
  value: string;
  devices: MediaDeviceInfo[];
  onChange: (deviceId: string) => void;
}) {
  // Chrome lists the default (and Windows' communications device) as entries of their own: the
  // first option already is the default.
  const options = [
    {id: "", label: m.core_voice_settings_default_device()},
    ...devices
      .filter(d => d.kind === kind && d.deviceId !== "default" && d.deviceId !== "communications")
      .map((d, i) => ({
        id: d.deviceId,
        label: d.label || m.core_voice_settings_unnamed_device({number: i + 1}),
      })),
  ];
  return (
    <Select
      variant="secondary"
      value={present(devices, kind, value)}
      onChange={next => {
        if (typeof next === "string") onChange(next);
      }}>
      <Label>{label}</Label>
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {options.map(option => (
            <ListBox.Item key={option.id} id={option.id} textValue={option.label}>
              {option.label}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}

function SettingSwitch({
  isSelected,
  onChange,
  children,
}: {
  isSelected: boolean;
  onChange: (isSelected: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <Switch isSelected={isSelected} onChange={onChange}>
      <Switch.Content>
        <Switch.Control>
          <Switch.Thumb />
        </Switch.Control>
        <span className="text-sm">{children}</span>
      </Switch.Content>
    </Switch>
  );
}

/** Records the next key pressed as the push-to-talk key (Escape gives up). */
function TalkKeyRecorder({
  value,
  onChange,
}: {
  value: VoiceSettings["pushToTalkKey"];
  onChange: (key: VoiceSettings["pushToTalkKey"]) => void;
}) {
  const [isRecording, setIsRecording] = useState(false);
  useEffect(() => {
    if (!isRecording) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setIsRecording(false);
      if (event.code !== "Escape") onChange({code: event.code, label: talkKeyLabel(event)});
    };
    // Capturing, so the key doesn't also reach the dialog (Escape would close it).
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isRecording, onChange]);
  return (
    <div className="flex items-center gap-2">
      <span className="text-sm">{m.core_voice_settings_talk_key()}</span>
      <kbd className="bg-default rounded px-2 py-0.5 font-mono text-sm">
        {isRecording ? "…" : value.label}
      </kbd>
      <Button size="sm" variant="secondary" onPress={() => setIsRecording(on => !on)}>
        {isRecording ? m.core_voice_settings_press_a_key() : m.core_voice_settings_change_key()}
      </Button>
    </div>
  );
}

function Section({title, children}: {title: string; children: React.ReactNode}) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-muted text-xs font-semibold tracking-wide uppercase">{title}</h3>
      {children}
    </section>
  );
}

/**
 * Voice & video settings, like Discord's: devices, how your mic opens, its sensitivity (with a
 * live meter while testing), its processing, and sounds. Kept in this browser (voice-settings.ts);
 * a call you're in follows each change.
 */
export default function VoiceSettingsDialog({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}) {
  const [settings, update] = useVoiceSettings();
  const [callSounds, setCallSounds] = useCallSounds();
  const [devices, refreshDevices] = useDevices();
  const [isTesting, setIsTesting] = useState(false);
  const {level, failed} = useMicTest(isTesting && isOpen, settings, devices);
  // Devices only have names once the mic is allowed: the test asks, so look again.
  const isHearing = level !== null;
  useEffect(() => {
    if (isHearing) refreshDevices();
  }, [isHearing, refreshDevices]);
  // Closing stops the test.
  const close = (open: boolean) => {
    if (!open) setIsTesting(false);
    onOpenChange(open);
  };
  const manualThresholdDb = settings.autoSensitivity ? null : settings.thresholdDb;
  const modifier = isMac ? "⌘" : "Ctrl";
  const modes: {id: InputMode; label: string}[] = [
    {id: "voiceActivity", label: m.core_voice_settings_voice_activity()},
    {id: "pushToTalk", label: m.core_voice_settings_push_to_talk()},
  ];

  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={close}>
      <Modal.Container scroll="inside">
        <Modal.Dialog className="sm:max-w-lg">
          <IconTooltip label={m.cn_common_close()}>
            <Modal.CloseTrigger />
          </IconTooltip>
          <Modal.Header>
            <Modal.Heading>{m.core_voice_settings_title()}</Modal.Heading>
          </Modal.Header>
          <Modal.Body className="flex flex-col gap-6">
            <Section title={m.core_voice_settings_devices()}>
              <DeviceSelect
                label={m.core_voice_settings_input_device()}
                kind="audioinput"
                value={settings.inputDevice}
                devices={devices}
                onChange={inputDevice => update({inputDevice})}
              />
              {canChooseOutput && (
                <DeviceSelect
                  label={m.core_voice_settings_output_device()}
                  kind="audiooutput"
                  value={settings.outputDevice}
                  devices={devices}
                  onChange={outputDevice => update({outputDevice})}
                />
              )}
              <DeviceSelect
                label={m.core_voice_settings_camera()}
                kind="videoinput"
                value={settings.camera}
                devices={devices}
                onChange={camera => update({camera})}
              />
            </Section>

            <Section title={m.core_voice_settings_mic_test()}>
              <p className="text-muted text-sm">{m.core_voice_settings_mic_test_help()}</p>
              <div className="flex items-center gap-3">
                <Button
                  size="sm"
                  variant={isTesting ? "secondary" : "primary"}
                  className="shrink-0"
                  onPress={() => {
                    // Inside the click: Safari only starts audio from one.
                    void callAudioContext()
                      .resume()
                      .catch(() => {});
                    setIsTesting(on => !on);
                  }}>
                  {isTesting
                    ? m.core_voice_settings_stop_test()
                    : m.core_voice_settings_start_test()}
                </Button>
                <LevelMeter level={level} manualThresholdDb={manualThresholdDb} />
              </div>
              {failed && (
                <p className="text-danger text-sm" role="alert">
                  {m.core_voice_mic_error()}
                </p>
              )}
            </Section>

            <Section title={m.core_voice_settings_input_mode()}>
              <Select
                variant="secondary"
                aria-label={m.core_voice_settings_input_mode()}
                value={settings.inputMode}
                onChange={next => {
                  const mode = modes.find(option => option.id === next);
                  if (mode) update({inputMode: mode.id});
                }}>
                <Select.Trigger>
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    {modes.map(option => (
                      <ListBox.Item key={option.id} id={option.id} textValue={option.label}>
                        {option.label}
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Select.Popover>
              </Select>
              {settings.inputMode === "pushToTalk" ? (
                <>
                  <TalkKeyRecorder
                    value={settings.pushToTalkKey}
                    onChange={pushToTalkKey => update({pushToTalkKey})}
                  />
                  <p className="text-muted text-sm">{m.core_voice_settings_push_to_talk_help()}</p>
                </>
              ) : (
                <>
                  <SettingSwitch
                    isSelected={settings.autoSensitivity}
                    onChange={autoSensitivity => update({autoSensitivity})}>
                    {m.core_voice_settings_auto_sensitivity()}
                  </SettingSwitch>
                  {!settings.autoSensitivity && (
                    <Slider
                      minValue={MANUAL_THRESHOLD.min}
                      maxValue={MANUAL_THRESHOLD.max}
                      step={1}
                      value={settings.thresholdDb}
                      onChange={value => {
                        if (typeof value === "number") update({thresholdDb: value});
                      }}>
                      <Label>{m.core_voice_settings_sensitivity()}</Label>
                      <Slider.Output>{`${settings.thresholdDb} dB`}</Slider.Output>
                      <Slider.Track>
                        <Slider.Fill />
                        <Slider.Thumb />
                      </Slider.Track>
                    </Slider>
                  )}
                  <p className="text-muted text-sm">{m.core_voice_settings_sensitivity_help()}</p>
                </>
              )}
            </Section>

            <Section title={m.core_voice_settings_processing()}>
              <SettingSwitch
                isSelected={settings.noiseSuppression}
                onChange={noiseSuppression => update({noiseSuppression})}>
                {m.core_voice_settings_noise_suppression()}
              </SettingSwitch>
              <SettingSwitch
                isSelected={settings.echoCancellation}
                onChange={echoCancellation => update({echoCancellation})}>
                {m.core_voice_settings_echo_cancellation()}
              </SettingSwitch>
              <SettingSwitch
                isSelected={settings.autoGainControl}
                onChange={autoGainControl => update({autoGainControl})}>
                {m.core_voice_settings_auto_gain()}
              </SettingSwitch>
            </Section>

            <Section title={m.core_voice_settings_sounds()}>
              <SettingSwitch isSelected={callSounds} onChange={setCallSounds}>
                {m.core_notif_pref_call_sounds()}
              </SettingSwitch>
              <SettingSwitch
                isSelected={settings.muteSounds}
                onChange={muteSounds => update({muteSounds})}>
                {m.core_voice_settings_mute_sounds()}
              </SettingSwitch>
            </Section>

            <Section title={m.core_voice_settings_shortcuts()}>
              <p className="text-muted text-sm">
                {m.core_voice_settings_shortcuts_help({
                  mute: `${modifier}+Shift+M`,
                  deafen: `${modifier}+Shift+D`,
                })}
              </p>
            </Section>
          </Modal.Body>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
