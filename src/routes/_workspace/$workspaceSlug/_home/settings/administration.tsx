import {Alert, Button, Card, Chip} from "@heroui/react";
import {useMutation} from "@tanstack/react-query";
import {createFileRoute} from "@tanstack/react-router";
import {ArchiveIcon, ArchiveRestoreIcon} from "lucide-react";
import {useState} from "react";
import {toast} from "sonner";
import {z} from "zod";

import {ConfirmDialog} from "@/components/confirm-dialog";
import {useAppForm} from "@/components/form";
import {AdministrationSkeleton} from "@/components/page-skeletons";
import {SpreadsheetChoice, VoiceChoice} from "@/components/workspace-tools";
import {useIsReadOnly} from "@/hooks/use-is-read-only";
import {oauthErrorSearch, useOAuthErrorToast} from "@/hooks/use-oauth-error-toast";
import {useWorkspace} from "@/hooks/use-workspace";
import {useIsWorkspaceOwner} from "@/hooks/use-workspace-role";
import {orpc} from "@/lib/orpc";
import {workspaceMutations} from "@/lib/workspace-mutations";
import {m} from "@/paraglide/messages";

export const Route = createFileRoute("/_workspace/$workspaceSlug/_home/settings/administration")({
  // Where the Google and Discord callbacks send the owner back, with any error.
  validateSearch: oauthErrorSearch,
  component: RouteComponent,
  pendingComponent: AdministrationSkeleton,
  head: () => ({meta: [{title: m.ws_admin_head_title()}]}),
});

function RouteComponent() {
  const {error_message: oauthError} = Route.useSearch();
  const navigate = Route.useNavigate();
  useOAuthErrorToast(oauthError, () =>
    navigate({search: prev => ({...prev, error_message: undefined}), replace: true})
  );
  const isOwner = useIsWorkspaceOwner();
  const isReadOnly = useIsReadOnly();
  // Owners can change these, unless the workspace is archived (then only the Archive card works,
  // so an owner can unarchive it).
  const canEdit = isOwner && !isReadOnly;
  return (
    <div className="flex flex-col gap-4">
      {!isOwner && (
        <Alert>
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{m.ws_admin_owners_only_title()}</Alert.Title>
            <Alert.Description>{m.ws_admin_owners_only_description()}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}
      <WorkspacePasswordCard canEdit={canEdit} />
      <SpreadsheetCard canEdit={canEdit} />
      <VoiceCard canEdit={canEdit} />
      <ArchiveWorkspaceCard isOwner={isOwner} />
      <DeleteWorkspaceCard />
    </div>
  );
}

function DeleteWorkspaceCard() {
  return (
    <Card>
      <Card.Header>
        <Card.Title>{m.ws_admin_delete_title()}</Card.Title>
        <Card.Description>{m.ws_admin_delete_description()}</Card.Description>
      </Card.Header>
      <Card.Footer>
        <Button variant="danger" isDisabled>
          {m.ws_admin_delete_button()}
        </Button>
      </Card.Footer>
    </Card>
  );
}

function ArchiveWorkspaceCard({isOwner}: {isOwner: boolean}) {
  const {workspaceSlug} = Route.useParams();
  const {archivedAt} = useWorkspace();
  const mutation = useMutation(orpc.workspaces.setArchived.mutationOptions());
  const [isConfirming, setIsConfirming] = useState(false);
  const isArchived = archivedAt !== null;
  const setArchived = (archived: boolean) =>
    mutation.mutate(
      {workspaceSlug, archived},
      {
        onSuccess: () => {
          setIsConfirming(false);
          toast.success(archived ? m.ws_admin_archived_toast() : m.ws_admin_unarchived_toast());
        },
        onError: () =>
          toast.error(
            archived ? m.ws_admin_archive_failed_toast() : m.ws_admin_unarchive_failed_toast()
          ),
      }
    );
  return (
    <Card>
      <Card.Header>
        <Card.Title className="flex items-center gap-2">
          {m.ws_admin_archive_title()}
          {isArchived && (
            <Chip size="sm" variant="soft">
              <Chip.Label>{m.ws_admin_archived_chip()}</Chip.Label>
            </Chip>
          )}
        </Card.Title>
        <Card.Description>
          {isArchived ? m.ws_admin_archived_description() : m.ws_admin_archive_description()}
        </Card.Description>
      </Card.Header>
      <Card.Footer>
        <Button
          variant="secondary"
          isDisabled={!isOwner}
          isPending={mutation.isPending}
          // Unarchiving only gives things back, so it doesn't ask.
          onPress={() => (isArchived ? setArchived(false) : setIsConfirming(true))}>
          {isArchived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
          {isArchived ? m.ws_admin_unarchive_button() : m.ws_admin_archive_button()}
        </Button>
      </Card.Footer>
      <ConfirmDialog
        isOpen={isConfirming}
        onOpenChange={setIsConfirming}
        heading={m.ws_admin_archive_confirm_heading()}
        confirmLabel={m.ws_admin_archive_button()}
        status="warning"
        isPending={mutation.isPending}
        onConfirm={() => setArchived(true)}>
        {m.ws_admin_archive_confirm_body()}
      </ConfirmDialog>
    </Card>
  );
}

function WorkspacePasswordCard({canEdit}: {canEdit: boolean}) {
  const {workspaceSlug} = Route.useParams();
  const workspace = useWorkspace();
  const mutation = useMutation(workspaceMutations.workspaces.update());
  const form = useAppForm({
    defaultValues: {password: workspace.password ?? ""},
    onSubmit: ({value}) => {
      mutation.mutate(
        {workspaceSlug, ...value},
        {onSuccess: () => toast.success(m.ws_admin_password_saved_toast())}
      );
      // Untouched again, the form follows the workspace (now showing this change) from here on.
      form.reset(value);
    },
  });

  return (
    <Card>
      <Card.Header>
        <Card.Title>{m.ws_admin_password_title()}</Card.Title>
        <Card.Description>{m.ws_admin_password_description()}</Card.Description>
      </Card.Header>
      <form.AppForm>
        <Card.Content>
          <form.Form>
            <form.AppField
              name="password"
              validators={{onSubmit: z.string().min(8, m.ws_admin_password_min_length())}}>
              {field => (
                <field.PasswordField
                  variant="secondary"
                  aria-label={m.ws_admin_password_title()}
                  // Members can still see it, to tell teammates how to join.
                  readOnly={!canEdit}
                />
              )}
            </form.AppField>
          </form.Form>
        </Card.Content>
        {canEdit && (
          <Card.Footer>
            <form.SubmitButton savesChanges>{m.ws_save()}</form.SubmitButton>
          </Card.Footer>
        )}
      </form.AppForm>
    </Card>
  );
}

function SpreadsheetCard({canEdit}: {canEdit: boolean}) {
  const {workspaceSlug} = Route.useParams();
  return (
    <Card>
      <SpreadsheetChoice
        isDisabled={!canEdit}
        workspaceSlug={workspaceSlug}
        redirectUrl={`/${workspaceSlug}/settings/administration`}
      />
    </Card>
  );
}

function VoiceCard({canEdit}: {canEdit: boolean}) {
  const {workspaceSlug} = Route.useParams();
  return (
    <Card>
      <VoiceChoice
        isDisabled={!canEdit}
        workspaceSlug={workspaceSlug}
        redirectUrl={`/${workspaceSlug}/settings/administration`}
      />
    </Card>
  );
}
