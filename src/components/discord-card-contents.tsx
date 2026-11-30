import {Stepper} from "@heroui-pro/react";
import {Button, Link, Skeleton} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import {useQuery} from "@tanstack/react-query";
import {useHydrated} from "@tanstack/react-router";
import {XIcon} from "lucide-react";

import {startOAuthFlow} from "@/lib/oauth-state";
import {orpc} from "@/lib/orpc";
import {m} from "@/paraglide/messages";
import type {DiscordSyncError} from "@/server/discord-sync-plan";

import {DisconnectDiscordDialog} from "./disconnect-discord-dialog";

function DiscordForm({
  children,
  redirectUrl,
  workspaceSlug,
}: {
  children: React.ReactNode;
  redirectUrl: string;
  workspaceSlug: string;
}) {
  const hydrated = useHydrated();
  return (
    <form
      method="GET"
      action="https://discord.com/oauth2/authorize"
      className="flex gap-2"
      // Bind the flow to this browser (see oauth-state.ts): the nonce goes in both the state and a
      // cookie, and the callback only accepts the code when they match.
      onSubmit={event => {
        const state = event.currentTarget.elements.namedItem("state");
        if (!(state instanceof HTMLInputElement)) return;
        state.value = new URLSearchParams({
          redirectUrl,
          workspaceSlug,
          nonce: startOAuthFlow(),
        }).toString();
      }}>
      <input type="hidden" name="client_id" value={import.meta.env.VITE_DISCORD_CLIENT_ID} />
      <input type="hidden" name="permissions" value="1040" />
      <input type="hidden" name="response_type" value="code" />
      <input
        type="hidden"
        name="redirect_uri"
        value={hydrated ? `${window.location.origin}/api/oauth/discord` : ""}
      />
      <input type="hidden" name="integration_type" value="0" />
      <input type="hidden" name="scope" value="bot" />
      <input
        type="hidden"
        name="state"
        value={new URLSearchParams({redirectUrl, workspaceSlug}).toString()}
      />
      {children}
    </form>
  );
}

/** What went wrong in the last channel sync, in words. */
function syncErrorText({kind, detail}: Pick<DiscordSyncError, "kind" | "detail">) {
  switch (kind) {
    case "permission":
      return m.ws_discord_sync_error_permission({detail});
    case "limit":
      return m.ws_discord_sync_error_limit({detail});
    case "rateLimited":
      return m.ws_discord_sync_error_rate_limited({detail});
    case "unavailable":
      return m.ws_discord_sync_error_unavailable({detail});
    case "other":
      return m.ws_discord_sync_error_other({detail});
    default:
      return kind satisfies never;
  }
}

/** The Discord setup: add the WOW bot to your server. */
export function DiscordSetup({
  workspaceSlug,
  redirectUrl,
  isDisabled = false,
}: {
  workspaceSlug: string;
  redirectUrl: string;
  /** Shows the connection without letting you change it (for members who aren't owners). */
  isDisabled?: boolean;
}) {
  const discordInfo = useQuery(
    orpc.workspaces.getDiscordInfo.queryOptions({input: {workspaceSlug}})
  );
  const serverId = discordInfo.data?.ok === true ? discordInfo.data.data?.id : undefined;
  // Only owners can fix what it reports (reconnect, or make room in the server).
  const syncError = useQuery({
    ...orpc.workspaces.discord.syncError.queryOptions({input: {workspaceSlug}}),
    enabled: !isDisabled && discordInfo.data?.ok === true,
  });
  return (
    <div>
      {!discordInfo.isLoading ? (
        <Stepper
          currentStep={discordInfo.data?.ok ? 1 : 0}
          orientation="vertical"
          // A broken connection shows its step in the danger color.
          className={
            discordInfo.data?.ok === false ? "[--stepper-active-color:var(--color-danger)]" : ""
          }>
          <Stepper.Step>
            {discordInfo.data?.ok === false ? (
              <Stepper.Indicator>
                <Stepper.Icon>
                  <XIcon />
                </Stepper.Icon>
              </Stepper.Indicator>
            ) : (
              <Stepper.Indicator />
            )}
            <Stepper.Content className="flex-1">
              <Stepper.Title>{m.ca_discord_connect()}</Stepper.Title>
              <Stepper.Description>
                {discordInfo.data?.ok === true ? (
                  <ParaglideMessage
                    message={m.ca_discord_connected_to}
                    inputs={{name: discordInfo.data.data?.name ?? ""}}
                    markup={{
                      link: ({children}) => (
                        <Link
                          href={`https://discord.com/channels/${serverId}`}
                          target="_blank"
                          rel="noopener noreferrer">
                          {children}
                          <Link.Icon />
                        </Link>
                      ),
                    }}
                  />
                ) : discordInfo.data?.ok === false ? (
                  <span className="text-danger">
                    {m.ca_discord_connection_error({error: discordInfo.data.error})}
                  </span>
                ) : (
                  m.ca_discord_add_bot()
                )}
                {discordInfo.data?.ok === true && syncError.data && (
                  <span className="text-danger mt-1 block">{syncErrorText(syncError.data)}</span>
                )}
              </Stepper.Description>
            </Stepper.Content>
            {discordInfo.data?.ok !== undefined ? (
              <DiscordForm redirectUrl={redirectUrl} workspaceSlug={workspaceSlug}>
                <Button type="submit" variant="secondary" isDisabled={isDisabled}>
                  {m.ca_discord_reconnect()}
                </Button>
                <DisconnectDiscordDialog workspaceSlug={workspaceSlug}>
                  <Button variant="danger" isDisabled={isDisabled}>
                    {m.ca_common_disconnect()}
                  </Button>
                </DisconnectDiscordDialog>
              </DiscordForm>
            ) : (
              <DiscordForm redirectUrl={redirectUrl} workspaceSlug={workspaceSlug}>
                <Button type="submit" isDisabled={isDisabled}>
                  {m.ca_discord_connect()}
                </Button>
              </DiscordForm>
            )}
          </Stepper.Step>
        </Stepper>
      ) : (
        <Skeleton className="h-8 w-full" />
      )}
    </div>
  );
}
