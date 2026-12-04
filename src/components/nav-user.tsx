import {Avatar, Dropdown, Header, Label, Separator, Skeleton} from "@heroui/react";
import {useQueryClient} from "@tanstack/react-query";
import {useRouter} from "@tanstack/react-router";
import {
  BarChart3Icon,
  BellOffIcon,
  BellRingIcon,
  ExternalLinkIcon,
  HeadphonesIcon,
  LogOut,
  MessageCircleQuestionIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  PuzzleIcon,
  SmilePlusIcon,
  SunIcon,
  UserCogIcon,
} from "lucide-react";
import {useState} from "react";
import {toast} from "sonner";

import {IconButton} from "@/components/icon-button";
import {useTheme} from "@/components/theme-provider";
import {forgetPushOnSignOut} from "@/features/notifications/push";
import {VoiceSettingsDialog} from "@/features/voice/voice-settings-entry";
import {authClient} from "@/lib/auth-client";
import {clearChatOutboxes} from "@/lib/chat-outbox";
import {useDoNotDisturb} from "@/lib/do-not-disturb";
import {openHelpChat} from "@/lib/help-chat";
import {useMyStatus} from "@/lib/my-status";
import {signingOut} from "@/lib/signed-out";
import {SUPPORT_URL, trackSupportClick} from "@/lib/support";
import {m} from "@/paraglide/messages";

import {StatusDialog} from "./status-dialog";
import {gravatarUrl} from "./user-hover-card";

/** `children` are extra menu items (e.g. the workspace section) shown above the account items. */
export function NavUser({children}: {children?: React.ReactNode}) {
  const {theme, setTheme} = useTheme();
  const [doNotDisturb, setDoNotDisturb] = useDoNotDisturb();
  const [myStatus] = useMyStatus();
  const [isStatusOpen, setIsStatusOpen] = useState(false);
  const [isVoiceSettingsOpen, setIsVoiceSettingsOpen] = useState(false);
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = authClient.useSession().data?.user;
  if (!user) {
    return <Skeleton className="size-8 rounded-full" />;
  }
  const src =
    user.image ?? (user.email ? gravatarUrl(user.email, {size: 96, d: "identicon"}) : undefined);
  return (
    <>
      <Dropdown>
        <IconButton variant="ghost" label={m.cn_nav_user_account_menu()}>
          <Avatar size="sm">
            <Avatar.Image src={src} alt="" />
            <Avatar.Fallback>
              {user.name
                .trim()
                .split(" ")
                .map(n => n[0]?.toUpperCase())
                .join("")
                .slice(0, 2)}
            </Avatar.Fallback>
          </Avatar>
        </IconButton>
        <Dropdown.Popover className="min-w-56" placement="bottom end">
          <Dropdown.Menu>
            <Dropdown.Section>
              <Header>
                <span className="text-foreground block truncate font-medium">{user.name}</span>
                <span className="text-muted block truncate font-normal">{user.email}</span>
              </Header>
            </Dropdown.Section>
            <Separator />
            {children}
            {children && <Separator />}
            <Dropdown.SubmenuTrigger>
              <Dropdown.Item id="theme" textValue={m.cn_nav_user_theme()}>
                <PaletteIcon />
                <Label>{m.cn_nav_user_theme()}</Label>
                <Dropdown.SubmenuIndicator />
              </Dropdown.Item>
              <Dropdown.Popover>
                <Dropdown.Menu
                  selectedKeys={[theme]}
                  selectionMode="single"
                  disallowEmptySelection
                  onSelectionChange={key => {
                    if (!(key instanceof Set)) return;
                    const value = key.values().next().value;
                    if (value === "light" || value === "dark" || value === "system") {
                      setTheme(value);
                    }
                  }}>
                  <Dropdown.Section>
                    <Header>{m.cn_nav_user_appearance()}</Header>
                    <Dropdown.Item id="light" textValue={m.cn_nav_user_light()}>
                      <Dropdown.ItemIndicator />
                      <SunIcon />
                      <Label>{m.cn_nav_user_light()}</Label>
                    </Dropdown.Item>
                    <Dropdown.Item id="dark" textValue={m.cn_nav_user_dark()}>
                      <Dropdown.ItemIndicator />
                      <MoonIcon />
                      <Label>{m.cn_nav_user_dark()}</Label>
                    </Dropdown.Item>
                    <Dropdown.Item id="system" textValue={m.cn_nav_user_system()}>
                      <Dropdown.ItemIndicator />
                      <MonitorIcon />
                      <Label>{m.cn_nav_user_system()}</Label>
                    </Dropdown.Item>
                  </Dropdown.Section>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown.SubmenuTrigger>
            <Dropdown.SubmenuTrigger>
              <Dropdown.Item id="notifications" textValue={m.cn_nav_user_notifications()}>
                <BellRingIcon />
                <Label>{m.cn_nav_user_notifications()}</Label>
                <Dropdown.SubmenuIndicator />
              </Dropdown.Item>
              <Dropdown.Popover>
                <Dropdown.Menu
                  selectedKeys={[user.notificationsDisabled ? "disabled" : "enabled"]}
                  selectionMode="single"
                  disallowEmptySelection
                  onSelectionChange={async key => {
                    if (key instanceof Set) {
                      const selected = key.values().next().value;
                      // better-auth reports failures in `error` rather than throwing.
                      const {error} = await authClient.updateUser({
                        notificationsDisabled: selected === "disabled",
                      });
                      if (error) {
                        toast.error(m.cn_nav_user_notifications_error());
                        return;
                      }
                      await queryClient.invalidateQueries();
                    }
                  }}>
                  <Dropdown.Item id="enabled" textValue={m.cn_nav_user_enabled()}>
                    <Dropdown.ItemIndicator />
                    <Label>{m.cn_nav_user_enabled()}</Label>
                  </Dropdown.Item>
                  <Dropdown.Item id="disabled" textValue={m.cn_nav_user_disabled()}>
                    <Dropdown.ItemIndicator />
                    <Label>{m.cn_nav_user_disabled()}</Label>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown.SubmenuTrigger>
            {/* Your status, like Slack's (emoji and message): the team sees it in hover cards and
                the online list. Opens the status dialog. */}
            <Dropdown.Item
              id="status"
              textValue={m.cn_status_heading()}
              onAction={() => setIsStatusOpen(true)}>
              {myStatus ? (
                <span className="flex size-4 items-center justify-center text-base leading-none">
                  {myStatus.emoji}
                </span>
              ) : (
                <SmilePlusIcon />
              )}
              <Label className="truncate">
                {myStatus ? myStatus.text || m.cn_nav_user_status_set() : m.cn_status_heading()}
              </Label>
            </Dropdown.Item>
            {/* This browser only: pauses pop-ups, desktop notifications and sounds. A submenu, like
                Theme and Notifications, so its checkmarks don't shift the main menu's items. */}
            <Dropdown.SubmenuTrigger>
              <Dropdown.Item id="do-not-disturb" textValue={m.cn_nav_user_dnd()}>
                <BellOffIcon />
                <Label>{m.cn_nav_user_dnd()}</Label>
                <Dropdown.SubmenuIndicator />
              </Dropdown.Item>
              <Dropdown.Popover>
                <Dropdown.Menu
                  selectedKeys={[doNotDisturb ? "on" : "off"]}
                  selectionMode="single"
                  disallowEmptySelection
                  onSelectionChange={key => {
                    if (!(key instanceof Set)) return;
                    const on = key.values().next().value === "on";
                    if (on === doNotDisturb) return;
                    setDoNotDisturb(on);
                    toast(on ? m.cn_nav_user_dnd_on_toast() : m.cn_nav_user_dnd_off_toast(), {
                      description: on ? m.cn_nav_user_dnd_on_description() : undefined,
                    });
                  }}>
                  <Dropdown.Item id="off" textValue={m.cn_nav_user_off()}>
                    <Dropdown.ItemIndicator />
                    <Label>{m.cn_nav_user_off()}</Label>
                  </Dropdown.Item>
                  <Dropdown.Item id="on" textValue={m.cn_nav_user_on()}>
                    <Dropdown.ItemIndicator />
                    <Label>{m.cn_nav_user_on()}</Label>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown.SubmenuTrigger>
            {/* This browser's mic, speakers, camera and call settings. */}
            <Dropdown.Item
              id="voice-settings"
              textValue={m.core_voice_settings_title()}
              onAction={() => setIsVoiceSettingsOpen(true)}>
              <HeadphonesIcon />
              <Label>{m.core_voice_settings_title()}</Label>
            </Dropdown.Item>
            <Dropdown.Item id="stats" textValue={m.cn_nav_user_my_stats()} href="/stats">
              <BarChart3Icon />
              <Label>{m.cn_nav_user_my_stats()}</Label>
            </Dropdown.Item>
            <Dropdown.Item id="account" textValue={m.cn_nav_user_account()} href="/profile">
              <UserCogIcon />
              <Label>{m.cn_nav_user_account()}</Label>
            </Dropdown.Item>
            <Dropdown.Item
              id="help"
              textValue={m.cn_nav_user_support()}
              onAction={() => openHelpChat("account_menu")}>
              <MessageCircleQuestionIcon />
              <Label>{m.cn_nav_user_support()}</Label>
            </Dropdown.Item>
            <Separator />
            <Dropdown.Item
              id="buy-me-a-puzzle"
              textValue={m.cn_nav_user_buy_puzzle()}
              href={SUPPORT_URL}
              target="_blank"
              onAction={() => trackSupportClick("account_menu")}>
              <PuzzleIcon />
              <Label>{m.cn_nav_user_buy_puzzle()}</Label>
              <ExternalLinkIcon className="absolute end-2" />
            </Dropdown.Item>
            <Separator />
            <Dropdown.Item
              id="log-out"
              textValue={m.cn_nav_user_log_out()}
              onAction={async () => {
                // While still signed in: this device stops getting the account's pushes.
                await forgetPushOnSignOut();
                signingOut();
                await authClient.signOut();
                await router.navigate({to: "/login"});
                // Nothing of this account's may show to whoever signs in next on this tab.
                queryClient.clear();
                clearChatOutboxes();
              }}>
              <LogOut />
              <Label>{m.cn_nav_user_log_out()}</Label>
            </Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
      <StatusDialog isOpen={isStatusOpen} onOpenChange={setIsStatusOpen} />
      <VoiceSettingsDialog isOpen={isVoiceSettingsOpen} onOpenChange={setIsVoiceSettingsOpen} />
    </>
  );
}
