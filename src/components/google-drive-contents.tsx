import {DrivePicker, DrivePickerDocsView} from "@googleworkspace/drive-picker-react";
import {Stepper} from "@heroui-pro/react";
import {Button, Link, Skeleton} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import {useMutation, useQuery} from "@tanstack/react-query";
import {useHydrated} from "@tanstack/react-router";
import {UsersIcon} from "lucide-react";
import {useState} from "react";
import {toast} from "sonner";

import {errorMessage} from "@/lib/errors";
import {startOAuthFlow} from "@/lib/oauth-state";
import {orpc} from "@/lib/orpc";
import {m} from "@/paraglide/messages";

/** The Google Drive setup: connect, then pick the folder and the template sheet. */
export function GoogleDriveSetup({
  workspaceSlug,
  redirectUrl,
  isDisabled = false,
}: {
  workspaceSlug: string;
  redirectUrl: string;
  /** Shows the connection without letting you change it (for members who aren't owners). */
  isDisabled?: boolean;
}) {
  const [openPicker, setOpenPicker] = useState<"folder" | "file" | null>(null);
  // Queries are invalidated after every successful mutation by the global MutationCache (router.tsx).
  const folderMutation = useMutation(orpc.workspaces.setGoogleFolderId.mutationOptions());
  const fileMutation = useMutation(orpc.workspaces.setGoogleTemplateFileId.mutationOptions());
  const handleOpenFolderPicker = () => setOpenPicker("folder");
  const handleOpenFilePicker = () => setOpenPicker("file");

  const state = useQuery(
    orpc.workspaces.getGoogleTokenState.queryOptions({input: {workspaceSlug}})
  );

  return (
    <>
      {openPicker && (
        <DrivePicker
          client-id={import.meta.env.VITE_GOOGLE_API_CLIENT_ID}
          developer-key={import.meta.env.VITE_GOOGLE_API_KEY}
          app-id="933519172272"
          onPicked={event => {
            setOpenPicker(null);
            const id = event.detail.docs[0]?.id;
            if (!id) return;
            toast.promise(
              openPicker === "folder"
                ? folderMutation.mutateAsync({workspaceSlug, folderId: id})
                : fileMutation.mutateAsync({workspaceSlug, fileId: id}),
              openPicker === "folder"
                ? {
                    loading: m.ca_drive_selecting_folder(),
                    success: m.ca_drive_folder_selected(),
                    error: (error: unknown) => errorMessage(error, m.ca_drive_folder_error()),
                  }
                : {
                    loading: m.ca_drive_selecting_template(),
                    success: m.ca_drive_template_selected(),
                    error: (error: unknown) => errorMessage(error, m.ca_drive_file_error()),
                  }
            );
          }}
          onCanceled={() => setOpenPicker(null)}
          onOauthError={() => {
            setOpenPicker(null);
            toast.error(m.ca_drive_connect_error());
          }}>
          {openPicker === "folder" ? (
            <DrivePickerDocsView
              view-id="FOLDERS"
              include-folders="true"
              select-folder-enabled="true"
            />
          ) : (
            <DrivePickerDocsView view-id="SPREADSHEETS" include-folders="true" />
          )}
        </DrivePicker>
      )}
      <div>
        {state.data ? (
          // The steps are done in order: state 0 = not connected, 1 = connected, 2 = folder chosen,
          // 3 = template chosen (all done).
          <Stepper currentStep={state.data.state} orientation="vertical">
            <Stepper.Step>
              <Stepper.Indicator />
              <Stepper.Content className="flex-1">
                <Stepper.Title>{m.ca_drive_connect_google()}</Stepper.Title>
                <Stepper.Description>
                  {state.data.state >= 1 ? m.ca_drive_connected() : m.ca_drive_connect_account()}
                </Stepper.Description>
              </Stepper.Content>
              <ConnectToGoogleForm workspaceSlug={workspaceSlug} redirectUrl={redirectUrl}>
                {state.data.state >= 1 ? (
                  <Button variant="secondary" type="submit" isDisabled={isDisabled}>
                    {m.ca_discord_reconnect()}
                  </Button>
                ) : (
                  <Button type="submit" isDisabled={isDisabled}>
                    {m.ca_drive_connect()}
                  </Button>
                )}
              </ConnectToGoogleForm>
              <Stepper.Separator />
            </Stepper.Step>
            <Stepper.Step>
              <Stepper.Indicator />
              <Stepper.Content className="flex-1">
                <Stepper.Title>{m.ca_drive_folder_title()}</Stepper.Title>
                <Stepper.Description>
                  {"folderLink" in state.data ? (
                    <ParaglideMessage
                      message={m.ca_drive_folder_link}
                      inputs={{name: state.data.folderName ?? ""}}
                      markup={{
                        link: ({children}) => (
                          <Link
                            href={state.data.folderLink}
                            target="_blank"
                            rel="noopener noreferrer">
                            {children}
                            <Link.Icon />
                          </Link>
                        ),
                      }}
                    />
                  ) : (
                    m.ca_drive_folder_hint()
                  )}
                </Stepper.Description>
              </Stepper.Content>
              <Button
                isDisabled={isDisabled || state.data.state < 1}
                variant={state.data.state === 1 ? "primary" : "secondary"}
                onPress={handleOpenFolderPicker}>
                {state.data.state >= 2 ? m.ca_drive_change_folder() : m.ca_drive_select_folder()}
              </Button>
              <Stepper.Separator />
            </Stepper.Step>
            <Stepper.Step>
              <Stepper.Indicator />
              <Stepper.Content className="flex-1">
                <Stepper.Title>{m.ca_drive_template_title()}</Stepper.Title>
                <Stepper.Description>
                  {"fileLink" in state.data ? (
                    <ParaglideMessage
                      message={m.ca_drive_file_link}
                      inputs={{name: state.data.fileName ?? ""}}
                      markup={{
                        link: ({children}) => (
                          <Link
                            href={state.data.fileLink}
                            target="_blank"
                            rel="noopener noreferrer">
                            {children}
                            <Link.Icon />
                          </Link>
                        ),
                      }}
                    />
                  ) : (
                    m.ca_drive_template_hint()
                  )}
                </Stepper.Description>
              </Stepper.Content>
              <Button
                isDisabled={isDisabled || state.data.state < 2}
                variant={state.data.state === 2 ? "primary" : "secondary"}
                onPress={handleOpenFilePicker}>
                {state.data.state >= 3 ? m.ca_drive_change_file() : m.ca_drive_select_file()}
              </Button>
            </Stepper.Step>
          </Stepper>
        ) : (
          <Skeleton className="h-[165.5px] w-full" />
        )}
        {state.data && state.data.state >= 2 && !isDisabled && (
          <ShareWithMembers workspaceSlug={workspaceSlug} />
        )}
      </div>
    </>
  );
}

function ConnectToGoogleForm({
  workspaceSlug,
  redirectUrl,
  children,
}: {
  workspaceSlug: string;
  redirectUrl: string;
  children: React.ReactNode;
}) {
  const hydrated = useHydrated();
  return (
    <form
      method="GET"
      action="https://accounts.google.com/o/oauth2/v2/auth"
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
      <input type="hidden" name="client_id" value={import.meta.env.VITE_GOOGLE_API_CLIENT_ID} />
      <input
        type="hidden"
        name="redirect_uri"
        value={hydrated ? `${window.location.origin}/api/oauth/google` : ""}
      />
      <input type="hidden" name="scope" value="https://www.googleapis.com/auth/drive.file" />
      <input type="hidden" name="response_type" value="code" />
      <input type="hidden" name="access_type" value="offline" />
      <input type="hidden" name="prompt" value="consent" />
      <input
        type="hidden"
        name="state"
        value={new URLSearchParams({redirectUrl, workspaceSlug}).toString()}
      />
      <input type="hidden" name="include_granted_scopes" value="false" />
      {children}
    </form>
  );
}

/**
 * Shares the folder with every member again. Members get the folder when they join, but that can
 * fail (a file added to the folder outside WOW, or an expired Google connection), and people who
 * joined before the folder was chosen never got it.
 */
function ShareWithMembers({workspaceSlug}: {workspaceSlug: string}) {
  const share = useMutation(orpc.workspaces.shareGoogleDriveFolderWithMembers.mutationOptions());
  const result = share.data;
  return (
    <div className="border-separator mt-4 flex flex-col gap-2 border-t pt-4">
      <div className="flex items-center justify-between gap-4">
        <p className="text-muted text-sm">{m.ca_drive_share_help()}</p>
        <Button
          variant="secondary"
          className="shrink-0"
          isPending={share.isPending}
          onPress={() =>
            share.mutate(
              {workspaceSlug},
              {onError: error => toast.error(error.message || m.ca_drive_share_error())}
            )
          }>
          <UsersIcon />
          {m.ca_drive_share_everyone()}
        </Button>
      </div>
      {result && (
        <output className="block text-sm">
          {result.blocked ? (
            <p className="text-danger">
              {result.blocked.detail}{" "}
              {result.blocked.blockingFileId && (
                <Link
                  href={`https://drive.google.com/open?id=${encodeURIComponent(result.blocked.blockingFileId)}`}
                  target="_blank"
                  rel="noopener noreferrer">
                  {m.ca_drive_open_file()}
                  <Link.Icon />
                </Link>
              )}
            </p>
          ) : (
            <p>{m.ca_drive_shared_with({count: result.shared})}</p>
          )}
          {result.failed.length > 0 && (
            <ul className="text-danger mt-1 flex flex-col gap-1">
              {result.failed.map(member => (
                <li key={member.email}>
                  {member.name} ({member.email}): {member.detail}
                </li>
              ))}
            </ul>
          )}
        </output>
      )}
    </div>
  );
}
