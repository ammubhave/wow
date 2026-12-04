import {Button, Card} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import {useMutation, useQueryClient, useSuspenseQuery} from "@tanstack/react-query";
import {createFileRoute, Link, useRouter} from "@tanstack/react-router";
import {MailIcon} from "lucide-react";
import {toast} from "sonner";

import {CardFormSkeleton} from "@/components/page-skeletons";
import PixelBlast from "@/components/pixel-blast";
import {forgetPushOnSignOut} from "@/features/notifications/push";
import {authClient} from "@/lib/auth-client";
import {clearChatOutboxes} from "@/lib/chat-outbox";
import {errorMessage} from "@/lib/errors";
import {orpc} from "@/lib/orpc";
import {signingOut} from "@/lib/signed-out";
import {workspaceMembershipChanged} from "@/lib/workspace-membership";
import {accentHex} from "@/lib/workspace-theme";
import {m} from "@/paraglide/messages";

/**
 * Where an emailed invitation's link goes (see `workspaces.invitations`). Signed-out visitors are
 * sent to log in (or sign up) first, then come back here.
 */
export const Route = createFileRoute("/_workspace/_app/workspaces/invite/$invitationId")({
  loader: ({context: {queryClient}, params: {invitationId}}) =>
    queryClient.ensureQueryData(
      orpc.workspaces.invitations.preview.queryOptions({input: {invitationId}})
    ),
  pendingComponent: CardFormSkeleton,
  errorComponent: () => (
    <InviteFrame title={m.pub_invite_not_found_title()}>
      <p className="text-muted text-sm">{m.pub_invite_not_found_text()}</p>
      <Link to="/workspaces" className="text-accent text-sm underline-offset-4 hover:underline">
        {m.pub_invite_go_to_workspaces()}
      </Link>
    </InviteFrame>
  ),
  component: RouteComponent,
  head: () => ({meta: [{title: m.pub_invite_head_title()}]}),
});

function InviteFrame({title, children}: {title: string; children: React.ReactNode}) {
  return (
    <div className="relative flex w-full flex-1 items-center justify-center px-4">
      <div className="absolute inset-0">
        <PixelBlast color={accentHex(undefined)} pixelSize={3} />
      </div>
      <div className="z-10 w-full max-w-sm">
        <Card>
          <Card.Header>
            <Card.Title>{title}</Card.Title>
          </Card.Header>
          <Card.Content className="flex flex-col gap-4">{children}</Card.Content>
        </Card>
      </div>
    </div>
  );
}

function RouteComponent() {
  const {invitationId} = Route.useParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const invite = useSuspenseQuery(
    orpc.workspaces.invitations.preview.queryOptions({input: {invitationId}})
  ).data;
  const accept = useMutation(
    orpc.workspaces.invitations.accept.mutationOptions({
      onSuccess: ({slug}) => {
        workspaceMembershipChanged(queryClient, slug);
        toast.success(
          invite.teamName
            ? m.pub_invite_welcome({team: invite.teamName})
            : m.pub_invite_welcome_generic()
        );
        void router.navigate({to: "/$workspaceSlug", params: {workspaceSlug: slug}});
      },
      onError: error => toast.error(errorMessage(error, m.pub_invite_accept_failed())),
    })
  );
  const team = (
    <div className="flex flex-col gap-0.5">
      <p className="font-semibold">{invite.teamName}</p>
      <p className="text-muted text-sm">{invite.eventName}</p>
    </div>
  );
  const goToWorkspace = (
    <Button
      fullWidth
      onPress={() =>
        void router.navigate({to: "/$workspaceSlug", params: {workspaceSlug: invite.slug}})
      }>
      {m.pub_invite_go_to_workspace()}
    </Button>
  );

  if (invite.isMember) {
    return (
      <InviteFrame title={m.pub_invite_already_member()}>
        {team}
        {goToWorkspace}
      </InviteFrame>
    );
  }
  if (invite.status !== "pending") {
    return (
      <InviteFrame
        title={
          invite.status === "expired"
            ? m.pub_invite_expired()
            : invite.status === "accepted"
              ? m.pub_invite_used()
              : m.pub_invite_cancelled()
        }>
        {team}
        <p className="text-muted text-sm">
          {m.pub_invite_ask_for_new({inviter: invite.inviterName})}
        </p>
      </InviteFrame>
    );
  }
  if (!invite.forYou) {
    return (
      <InviteFrame title={m.pub_invite_someone_else()}>
        {team}
        <p className="text-muted text-sm">
          <ParaglideMessage
            message={m.pub_invite_someone_else_text}
            inputs={{
              inviter: invite.inviterName,
              email: invite.email,
              signedInAs: invite.signedInAs,
            }}
            markup={{strong: ({children}) => <strong>{children}</strong>}}
          />
        </p>
        <Button
          variant="secondary"
          fullWidth
          onPress={() =>
            void forgetPushOnSignOut()
              .then(() => {
                signingOut();
                return authClient.signOut();
              })
              .then(() =>
                router.navigate({
                  to: "/login",
                  search: {redirectTo: `/workspaces/invite/${invitationId}`},
                })
              )
              // Nothing of this account's (this invite's preview included) may show to whoever
              // signs in next.
              .then(() => queryClient.clear())
              .then(clearChatOutboxes)
          }>
          {m.pub_invite_switch_account()}
        </Button>
      </InviteFrame>
    );
  }
  return (
    <InviteFrame title={m.pub_invite_title()}>
      <p className="text-muted text-sm">{m.pub_invite_text({inviter: invite.inviterName})}</p>
      {team}
      <Button fullWidth isPending={accept.isPending} onPress={() => accept.mutate({invitationId})}>
        <MailIcon />
        {m.pub_invite_join()}
      </Button>
    </InviteFrame>
  );
}
