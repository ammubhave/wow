import {Avatar, Dropdown, Header, Label, Separator, Skeleton} from "@heroui/react";
import {useQueryClient} from "@tanstack/react-query";
import {useRouter} from "@tanstack/react-router";
import {
  BarChart3Icon,
  BellOffIcon,
  CircleDotIcon,
  BellRingIcon,
  ExternalLinkIcon,
  LogOut,
  MessageCircleQuestionIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  PuzzleIcon,
  SunIcon,
  UserCogIcon,
} from "lucide-react";
import {toast} from "sonner";

import {IconButton} from "@/components/icon-button";
import {useTheme} from "@/components/theme-provider";
import {forgetPushOnSignOut} from "@/features/notifications/push";
import {authClient} from "@/lib/auth-client";
import {useDoNotDisturb} from "@/lib/do-not-disturb";
import {openHelpChat} from "@/lib/help-chat";
import {STATUS_LABELS, useMyStatus} from "@/lib/my-status";
import {PRESENCE_STATUSES} from "@/lib/presence-status";
import {SUPPORT_URL, trackSupportClick} from "@/lib/support";

import {gravatarUrl} from "./user-hover-card";

/** `children` are extra menu items (e.g. the workspace section) shown above the account items. */
export function NavUser({children}: {children?: React.ReactNode}) {
  const {theme, setTheme} = useTheme();
  const [doNotDisturb, setDoNotDisturb] = useDoNotDisturb();
  const [myStatus, setMyStatus] = useMyStatus();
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
        <IconButton variant="ghost" label="Account menu">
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
              <Dropdown.Item id="theme" textValue="Theme">
                <PaletteIcon />
                <Label>Theme</Label>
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
                    <Header>Appearance</Header>
                    <Dropdown.Item id="light" textValue="Light">
                      <Dropdown.ItemIndicator />
                      <SunIcon />
                      <Label>Light</Label>
                    </Dropdown.Item>
                    <Dropdown.Item id="dark" textValue="Dark">
                      <Dropdown.ItemIndicator />
                      <MoonIcon />
                      <Label>Dark</Label>
                    </Dropdown.Item>
                    <Dropdown.Item id="system" textValue="System">
                      <Dropdown.ItemIndicator />
                      <MonitorIcon />
                      <Label>System</Label>
                    </Dropdown.Item>
                  </Dropdown.Section>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown.SubmenuTrigger>
            <Dropdown.SubmenuTrigger>
              <Dropdown.Item id="notifications" textValue="Notifications">
                <BellRingIcon />
                <Label>Notifications</Label>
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
                        toast.error("Could not change your email notifications. Try again.");
                        return;
                      }
                      await queryClient.invalidateQueries();
                    }
                  }}>
                  <Dropdown.Item id="enabled" textValue="Enabled">
                    <Dropdown.ItemIndicator />
                    <Label>Enabled</Label>
                  </Dropdown.Item>
                  <Dropdown.Item id="disabled" textValue="Disabled">
                    <Dropdown.ItemIndicator />
                    <Label>Disabled</Label>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown.SubmenuTrigger>
            {/* Your status, for the team: shown in hover cards and the online list (presence). */}
            <Dropdown.SubmenuTrigger>
              <Dropdown.Item id="status" textValue="Status">
                <CircleDotIcon />
                <Label>Status</Label>
                <Dropdown.SubmenuIndicator />
              </Dropdown.Item>
              <Dropdown.Popover>
                <Dropdown.Menu
                  selectedKeys={[myStatus ?? "active"]}
                  selectionMode="single"
                  disallowEmptySelection
                  onSelectionChange={key => {
                    if (!(key instanceof Set)) return;
                    const value = key.values().next().value;
                    setMyStatus(
                      value === "away" || value === "break" || value === "sleeping" ? value : null
                    );
                  }}>
                  <Dropdown.Item id="active" textValue="Active">
                    <Dropdown.ItemIndicator />
                    <Label>Active</Label>
                  </Dropdown.Item>
                  {PRESENCE_STATUSES.map(id => (
                    <Dropdown.Item key={id} id={id} textValue={STATUS_LABELS[id].label}>
                      <Dropdown.ItemIndicator />
                      <Label>
                        {STATUS_LABELS[id].emoji} {STATUS_LABELS[id].label}
                      </Label>
                    </Dropdown.Item>
                  ))}
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown.SubmenuTrigger>
            {/* This browser only: pauses pop-ups, desktop notifications and sounds. A submenu, like
                Theme and Notifications, so its checkmarks don't shift the main menu's items. */}
            <Dropdown.SubmenuTrigger>
              <Dropdown.Item id="do-not-disturb" textValue="Do not disturb">
                <BellOffIcon />
                <Label>Do not disturb</Label>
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
                    toast(on ? "Do not disturb is on" : "Do not disturb is off", {
                      description: on
                        ? "Pop-ups and sounds are paused in this browser. The bell still collects notifications."
                        : undefined,
                    });
                  }}>
                  <Dropdown.Item id="off" textValue="Off">
                    <Dropdown.ItemIndicator />
                    <Label>Off</Label>
                  </Dropdown.Item>
                  <Dropdown.Item id="on" textValue="On">
                    <Dropdown.ItemIndicator />
                    <Label>On</Label>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown.SubmenuTrigger>
            <Dropdown.Item id="stats" textValue="My stats" href="/stats">
              <BarChart3Icon />
              <Label>My stats</Label>
            </Dropdown.Item>
            <Dropdown.Item id="account" textValue="Account" href="/profile">
              <UserCogIcon />
              <Label>Account</Label>
            </Dropdown.Item>
            <Dropdown.Item
              id="help"
              textValue="Support & feedback"
              onAction={() => openHelpChat("account_menu")}>
              <MessageCircleQuestionIcon />
              <Label>Support &amp; feedback</Label>
            </Dropdown.Item>
            <Separator />
            <Dropdown.Item
              id="buy-me-a-puzzle"
              textValue="Buy me a puzzle"
              href={SUPPORT_URL}
              target="_blank"
              onAction={() => trackSupportClick("account_menu")}>
              <PuzzleIcon />
              <Label>Buy me a puzzle</Label>
              <ExternalLinkIcon className="absolute right-2" />
            </Dropdown.Item>
            <Separator />
            <Dropdown.Item
              id="log-out"
              textValue="Log out"
              onAction={async () => {
                // While still signed in: this device stops getting the account's pushes.
                await forgetPushOnSignOut();
                await authClient.signOut();
                await router.navigate({to: "/login"});
                // Nothing of this account's may show to whoever signs in next on this tab.
                queryClient.clear();
              }}>
              <LogOut />
              <Label>Log out</Label>
            </Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
    </>
  );
}
