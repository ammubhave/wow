import {
  AlertDialog,
  Avatar,
  Button,
  Card,
  Chip,
  Description,
  Label,
  ListBox,
  Select,
  TextArea,
  TextField,
} from "@heroui/react";
import {useMutation, useQuery, useQueryClient, useSuspenseQuery} from "@tanstack/react-query";
import {createFileRoute, useNavigate} from "@tanstack/react-router";
import {LinkIcon, MailIcon, RotateCwIcon, UserMinusIcon, XIcon} from "lucide-react";
import {useState} from "react";
import {toast} from "sonner";
import {cn} from "tailwind-variants";
import {z} from "zod";

import {ConfirmDialog} from "@/components/confirm-dialog";
import {ControlledAlertDialog} from "@/components/controlled-dialog";
import {CopiedIcon, useCopied} from "@/components/copy-feedback";
import {IconButton, IconTooltip} from "@/components/icon-button";
import {MembersSkeleton} from "@/components/page-skeletons";
import {gravatarUrl} from "@/components/user-hover-card";
import {useIsReadOnly} from "@/hooks/use-is-read-only";
import {useWorkspace} from "@/hooks/use-workspace";
import {authClient} from "@/lib/auth-client";
import {errorMessage} from "@/lib/errors";
import {joinLinkWithPassword} from "@/lib/join-password";
import {orpc} from "@/lib/orpc";
import {workspaceMembershipChanged} from "@/lib/workspace-membership";
import {m} from "@/paraglide/messages";

export const Route = createFileRoute("/_workspace/$workspaceSlug/_home/settings/members")({
  loader: ({context: {queryClient}, params: {workspaceSlug}}) => {
    // Owners also see the invitations still pending (in the invite card, above the members), so
    // fetch those alongside rather than after. (Only owners may list them.)
    const isOwner =
      queryClient.getQueryData(
        orpc.workspaces.members.get.queryOptions({input: {workspaceSlug}}).queryKey
      )?.role === "owner";
    return Promise.all([
      queryClient.ensureQueryData(
        orpc.workspaces.members.list.queryOptions({input: {workspaceSlug}})
      ),
      isOwner &&
        queryClient.prefetchQuery(
          orpc.workspaces.invitations.list.queryOptions({input: {workspaceSlug}})
        ),
    ]);
  },
  pendingComponent: MembersSkeleton,
  component: RouteComponent,
  head: () => ({meta: [{title: m.ws_members_head_title()}]}),
});

const ROLES = [
  {id: "owner", label: () => m.ws_members_role_owner()},
  {id: "member", label: () => m.ws_members_role_member()},
] as const;

function RouteComponent() {
  const {workspaceSlug} = Route.useParams();
  const me = authClient.useSession().data?.user.id;
  const {members, myRole} = useSuspenseQuery(
    orpc.workspaces.members.list.queryOptions({input: {workspaceSlug}})
  ).data;
  const updateRole = useMutation(orpc.workspaces.members.updateRole.mutationOptions());
  const isReadOnly = useIsReadOnly();
  const [isSteppingDown, setIsSteppingDown] = useState(false);
  const setRole = (userId: string, name: string, role: "owner" | "member") =>
    updateRole.mutate(
      {workspaceSlug, userId, role},
      {
        // (Every query refetches after a mutation, so your own role updates too.)
        onSuccess: () => {
          setIsSteppingDown(false);
          toast.success(
            userId === me
              ? m.ws_members_you_now_member_toast()
              : role === "owner"
                ? m.ws_members_now_owner_toast({name})
                : m.ws_members_now_member_toast({name})
          );
        },
        onError: error => {
          setIsSteppingDown(false);
          toast.error(errorMessage(error, m.ws_members_role_change_failed_toast()));
        },
      }
    );
  // Owners first, then by name.
  const sorted = members.toSorted(
    (a, b) =>
      Number(b.role === "owner") - Number(a.role === "owner") ||
      a.user.name.localeCompare(b.user.name)
  );

  return (
    <div className="flex flex-col gap-4">
      {/* An archived workspace takes no new members, but its owners can still cancel the
          invitations left pending. Owners invite by email too; anyone can share the link and
          password. */}
      {myRole === "owner" && !isReadOnly && <InviteCard workspaceSlug={workspaceSlug} />}
      {myRole === "owner" && isReadOnly && (
        <ArchivedPendingInvitations workspaceSlug={workspaceSlug} />
      )}
      {myRole !== "owner" && !isReadOnly && (
        <Card>
          <Card.Header>
            <Card.Title>{m.ws_members_invite_teammates_title()}</Card.Title>
          </Card.Header>
          <Card.Content>
            <ShareLinkAndPassword workspaceSlug={workspaceSlug} heading={null} />
          </Card.Content>
        </Card>
      )}
      <Card>
        <Card.Header>
          <Card.Title>{m.ws_members_title({count: members.length})}</Card.Title>
          <Card.Description>{m.ws_members_description()}</Card.Description>
        </Card.Header>
        <Card.Content className="flex flex-col gap-3">
          {sorted.map(member => (
            <div key={member.user.id} className="flex items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-2">
                <Avatar>
                  <Avatar.Image src={member.user.image ?? gravatarUrl(member.user.email)} />
                  <Avatar.Fallback>{member.user.name?.[0]}</Avatar.Fallback>
                </Avatar>
                <div className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">
                    {member.user.name}
                    {member.user.id === me && (
                      <span className="text-muted font-normal"> {m.ws_members_you_suffix()}</span>
                    )}
                  </span>
                  {myRole === "owner" && (
                    <span className="text-muted truncate text-xs">{member.user.email}</span>
                  )}
                </div>
              </div>
              {myRole === "owner" ? (
                <div className="flex shrink-0 items-center gap-1">
                  <Select
                    aria-label={m.ws_members_role_aria({name: member.user.name})}
                    className="w-32 shrink-0"
                    variant="secondary"
                    value={member.role}
                    isDisabled={updateRole.isPending}
                    onChange={role => {
                      if (role !== "owner" && role !== "member") return;
                      if (role === member.role) return;
                      // Stepping down yourself takes Settings away from you, so it asks first.
                      if (member.user.id === me) setIsSteppingDown(true);
                      else setRole(member.user.id, member.user.name, role);
                    }}>
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        {ROLES.map(role => (
                          <ListBox.Item key={role.id} id={role.id} textValue={role.label()}>
                            {role.label()}
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>
                  {member.user.id !== me && (
                    <RemoveMemberButton
                      workspaceSlug={workspaceSlug}
                      userId={member.user.id}
                      name={member.user.name}
                    />
                  )}
                </div>
              ) : (
                member.role === "owner" && (
                  <Chip size="sm" variant="secondary">
                    {m.ws_members_role_owner()}
                  </Chip>
                )
              )}
            </div>
          ))}
        </Card.Content>
      </Card>
      {me && (
        <ConfirmDialog
          isOpen={isSteppingDown}
          onOpenChange={setIsSteppingDown}
          heading={m.ws_members_step_down_heading()}
          confirmLabel={m.ws_members_step_down_confirm()}
          status="warning"
          isPending={updateRole.isPending}
          onConfirm={() => setRole(me, "", "member")}>
          {m.ws_members_step_down_body()}
        </ConfirmDialog>
      )}
      <LeaveWorkspaceCard workspaceSlug={workspaceSlug} />
    </div>
  );
}

/** Leave the workspace yourself, after asking. */
function LeaveWorkspaceCard({workspaceSlug}: {workspaceSlug: string}) {
  const navigate = useNavigate();
  const {teamName, name} = useWorkspace();
  const queryClient = useQueryClient();
  const leaveMutation = useMutation(orpc.workspaces.leave.mutationOptions());
  const [isConfirming, setIsConfirming] = useState(false);
  const workspaceName = teamName || name;
  return (
    <Card>
      <Card.Header>
        <Card.Title>{m.ws_members_leave_title()}</Card.Title>
        <Card.Description>{m.ws_members_leave_description()}</Card.Description>
      </Card.Header>
      <Card.Footer>
        <Button variant="danger" onPress={() => setIsConfirming(true)}>
          {m.ws_members_leave_button()}
        </Button>
      </Card.Footer>
      <ConfirmDialog
        isOpen={isConfirming}
        onOpenChange={setIsConfirming}
        heading={m.ws_members_leave_confirm_heading({workspace: workspaceName})}
        confirmLabel={m.ws_members_leave_title()}
        isPending={leaveMutation.isPending}
        onConfirm={() =>
          leaveMutation.mutate(
            {workspaceSlug},
            {
              onSuccess: async () => {
                toast.success(m.ws_members_left_toast({workspace: workspaceName}));
                await navigate({to: "/workspaces"});
                workspaceMembershipChanged(queryClient, workspaceSlug);
              },
              onError: error => {
                setIsConfirming(false);
                toast.error(errorMessage(error, m.ws_members_leave_failed_toast()));
              },
            }
          )
        }>
        {m.ws_members_leave_confirm_body()}
      </ConfirmDialog>
    </Card>
  );
}

/** Removes someone from the workspace, after asking (owners only; not yourself: that's Leave). */
function RemoveMemberButton({
  workspaceSlug,
  userId,
  name,
}: {
  workspaceSlug: string;
  userId: string;
  name: string;
}) {
  const [open, setOpen] = useState(false);
  const remove = useMutation(orpc.workspaces.members.remove.mutationOptions());
  return (
    <ControlledAlertDialog
      isOpen={open}
      onOpenChange={setOpen}
      trigger={
        <IconButton variant="ghost" size="sm" label={m.ws_members_remove_aria({name})}>
          <UserMinusIcon />
        </IconButton>
      }>
      <AlertDialog.Container size="sm">
        <AlertDialog.Dialog>
          <IconTooltip label={m.ws_members_close()}>
            <AlertDialog.CloseTrigger />
          </IconTooltip>
          <AlertDialog.Header>
            <AlertDialog.Icon status="danger" />
            <AlertDialog.Heading>{m.ws_members_remove_heading({name})}</AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Body>
            <p>{m.ws_members_remove_body()}</p>
          </AlertDialog.Body>
          <AlertDialog.Footer>
            <Button slot="close" variant="tertiary">
              {m.ws_members_cancel()}
            </Button>
            <Button
              variant="danger"
              isPending={remove.isPending}
              onPress={() =>
                remove.mutate(
                  {workspaceSlug, userId},
                  {
                    onSuccess: result => {
                      setOpen(false);
                      // Their Drive access is taken away in the background; owners are told
                      // if that fails.
                      toast.success(
                        result.drive === "removing"
                          ? m.ws_members_removed_drive_toast({name})
                          : m.ws_members_removed_toast({name})
                      );
                    },
                    onError: error =>
                      toast.error(errorMessage(error, m.ws_members_remove_failed_toast({name}))),
                  }
                )
              }>
              {m.ws_members_remove_button()}
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </ControlledAlertDialog>
  );
}

/** The addresses in what was typed or pasted (commas, spaces or new lines between them). */
function parseEmails(text: string) {
  const parts = text
    .split(/[\s,;]+/)
    .map(part => part.replace(/^<|>$/g, "").trim())
    .filter(Boolean);
  const valid = parts.filter(part => z.email().safeParse(part).success);
  return {
    valid: [...new Set(valid.map(email => email.toLowerCase()))],
    invalid: parts.filter(p => !valid.includes(p)),
  };
}

const daysLeft = (date: Date) => Math.max(1, Math.ceil((date.getTime() - Date.now()) / 86_400_000));

/** Owners invite people by email, and see (resend, cancel) the invitations still pending. */
function InviteCard({workspaceSlug}: {workspaceSlug: string}) {
  const [text, setText] = useState("");
  const {valid, invalid} = parseEmails(text);
  const send = useMutation(orpc.workspaces.invitations.send.mutationOptions());

  const onSend = () =>
    send.mutate(
      {workspaceSlug, emails: valid},
      {
        onSuccess: results => {
          const sent = results.filter(result => result.ok);
          const failed = results.filter(result => !result.ok);
          if (sent.length > 0) {
            toast.success(
              sent.length === 1
                ? m.ws_members_invitation_sent_toast({email: sent[0]!.email})
                : m.ws_members_invitations_sent_toast({count: sent.length})
            );
          }
          for (const result of failed) toast.error(`${result.email}: ${result.message}`);
          // Keep what didn't go (and anything that wasn't an address), to fix and send again.
          setText([...failed.map(result => result.email), ...invalid].join("\n"));
        },
        onError: error => toast.error(errorMessage(error, m.ws_members_send_failed_toast())),
      }
    );

  return (
    <Card>
      <Card.Header>
        <Card.Title>{m.ws_members_invite_title()}</Card.Title>
        <Card.Description>{m.ws_members_invite_description()}</Card.Description>
      </Card.Header>
      <Card.Content className="flex flex-col gap-4">
        <TextField variant="secondary" value={text} onChange={setText}>
          <Label>{m.ws_members_emails_label()}</Label>
          <TextArea rows={3} placeholder={m.ws_members_emails_placeholder()} />
          {invalid.length > 0 && (
            <Description className="text-danger">
              {m.ws_members_emails_invalid({emails: invalid.join(", ")})}
            </Description>
          )}
        </TextField>
        <div>
          <Button isDisabled={valid.length === 0} isPending={send.isPending} onPress={onSend}>
            <MailIcon />
            {valid.length > 1
              ? m.ws_members_send_invitations({count: valid.length})
              : m.ws_members_send_invitation()}
          </Button>
        </div>
        <ShareLinkAndPassword workspaceSlug={workspaceSlug} />
        <PendingInvitations workspaceSlug={workspaceSlug} canResend />
      </Card.Content>
    </Card>
  );
}

/** The invitations still pending, to resend (unless archived) or cancel. */
function PendingInvitations({
  workspaceSlug,
  canResend,
}: {
  workspaceSlug: string;
  canResend: boolean;
}) {
  const pending = useQuery(orpc.workspaces.invitations.list.queryOptions({input: {workspaceSlug}}));
  const resend = useMutation(orpc.workspaces.invitations.resend.mutationOptions());
  const cancel = useMutation(orpc.workspaces.invitations.cancel.mutationOptions());
  if (!pending.data || pending.data.length === 0) return null;
  return (
    <section aria-label={m.ws_members_pending_aria()} className="flex flex-col gap-2">
      <h3 className="text-muted text-xs font-medium tracking-wide uppercase">
        {m.ws_members_pending_title({count: pending.data.length})}
      </h3>
      <ul className="flex flex-col">
        {pending.data.map(invitation => (
          <li key={invitation.id} className="flex items-center gap-2 py-2">
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">{invitation.email}</span>
              <span className="text-muted text-xs">
                {m.ws_members_pending_line({
                  inviter: invitation.inviterName,
                  count: daysLeft(invitation.expiresAt),
                })}
              </span>
            </div>
            {canResend && (
              <Button
                size="sm"
                variant="ghost"
                isDisabled={resend.isPending}
                aria-label={m.ws_members_resend_aria({email: invitation.email})}
                onPress={() =>
                  resend.mutate(
                    {workspaceSlug, invitationId: invitation.id},
                    {
                      onSuccess: () =>
                        toast.success(m.ws_members_resent_toast({email: invitation.email})),
                      onError: error =>
                        toast.error(errorMessage(error, m.ws_members_resend_failed_toast())),
                    }
                  )
                }>
                <RotateCwIcon />
                {m.ws_members_resend_button()}
              </Button>
            )}
            <IconButton
              size="sm"
              variant="ghost"
              isDisabled={cancel.isPending}
              label={m.ws_members_cancel_invitation_aria({email: invitation.email})}
              onPress={() =>
                cancel.mutate(
                  {workspaceSlug, invitationId: invitation.id},
                  {
                    onSuccess: () =>
                      toast.success(m.ws_members_cancelled_toast({email: invitation.email})),
                    onError: error =>
                      toast.error(errorMessage(error, m.ws_members_cancel_failed_toast())),
                  }
                )
              }>
              <XIcon />
            </IconButton>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** An archived workspace invites nobody new, but its leftover invitations can still be cancelled. */
function ArchivedPendingInvitations({workspaceSlug}: {workspaceSlug: string}) {
  const pending = useQuery(orpc.workspaces.invitations.list.queryOptions({input: {workspaceSlug}}));
  if (!pending.data || pending.data.length === 0) return null;
  return (
    <Card>
      <Card.Content>
        <PendingInvitations workspaceSlug={workspaceSlug} canResend={false} />
      </Card.Content>
    </Card>
  );
}

/** Copies `text` and says `copiedMessage`; true when it did. */
const copy = (text: string, copiedMessage: string) =>
  navigator.clipboard.writeText(text).then(
    () => {
      toast.success(copiedMessage);
      return true;
    },
    () => {
      toast.error(m.ws_members_copy_failed_toast());
      return false;
    }
  );

/**
 * The other way in: the invitation link and the workspace password, e.g. for the team's group chat
 * (anyone who has both can join).
 */
function ShareLinkAndPassword({
  workspaceSlug,
  heading = m.ws_members_share_heading(),
}: {
  workspaceSlug: string;
  /** null: the card's own title says it. */
  heading?: string | null;
}) {
  const workspace = useWorkspace();
  const link = `https://join.wafflehaus.io/${workspaceSlug}`;
  const password = workspace.password ?? "";
  // One link that joins in a click: the password rides along (see lib/join-password.ts).
  const oneClickLink = joinLinkWithPassword(workspaceSlug, password);
  const [linkCopied, markLinkCopied] = useCopied();
  const [passwordCopied, markPasswordCopied] = useCopied();
  const [bothCopied, markBothCopied] = useCopied();
  return (
    <section
      aria-label={m.ws_members_share_aria()}
      className={cn("flex flex-col gap-2", heading && "pt-4")}>
      {heading && (
        <h3 className="text-muted text-xs font-medium tracking-wide uppercase">{heading}</h3>
      )}
      <p className="text-muted text-sm">{m.ws_members_share_description()}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted text-xs">{m.ws_members_share_link_label()}</dt>
        <dd className="truncate font-mono text-xs">{link}</dd>
        <dd>
          <IconButton
            size="sm"
            variant="ghost"
            label={m.ws_members_copy_link_aria()}
            onPress={() =>
              void copy(link, m.ws_members_link_copied_toast()).then(ok => ok && markLinkCopied())
            }>
            <CopiedIcon copied={linkCopied} />
          </IconButton>
        </dd>
        <dt className="text-muted text-xs">{m.ws_members_share_password_label()}</dt>
        <dd className="truncate font-mono text-xs">{password}</dd>
        <dd>
          <IconButton
            size="sm"
            variant="ghost"
            label={m.ws_members_copy_password_aria()}
            onPress={() =>
              void copy(password, m.ws_members_password_copied_toast()).then(
                ok => ok && markPasswordCopied()
              )
            }>
            <CopiedIcon copied={passwordCopied} />
          </IconButton>
        </dd>
      </dl>
      <div>
        <Button
          size="sm"
          variant="secondary"
          onPress={() =>
            void copy(oneClickLink, m.ws_members_link_with_password_copied_toast()).then(
              ok => ok && markBothCopied()
            )
          }>
          <CopiedIcon copied={bothCopied} icon={<LinkIcon />} />
          {m.ws_members_copy_link_with_password()}
        </Button>
      </div>
    </section>
  );
}
