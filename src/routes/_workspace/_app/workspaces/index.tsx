import {ItemCard, ItemCardGroup} from "@heroui-pro/react";
import {
  Button,
  buttonVariants,
  Card,
  Chip,
  EmptyState,
  ProgressBar,
  Separator,
} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {createFileRoute, Link, useRouter} from "@tanstack/react-router";
import {
  ArrowRightIcon,
  CalendarIcon,
  ChevronRightIcon,
  GlobeIcon,
  LogInIcon,
  MapPinIcon,
  PlusIcon,
  UsersIcon,
} from "lucide-react";
import {Fragment, useState} from "react";
import {toast} from "sonner";
import {z} from "zod";

import {useAppForm} from "@/components/form";
import {HuntsComingUp, huntsComingUpQueryOptions} from "@/components/hunts-coming-up";
import {Optional} from "@/components/optional";
import {Page} from "@/components/page";
import {WorkspaceListSkeleton, WorkspacesSkeleton} from "@/components/page-skeletons";
import {intlLocale} from "@/lib/direction";
import {errorMessage} from "@/lib/errors";
import {orpc} from "@/lib/orpc";
import {workspaceMembershipChanged} from "@/lib/workspace-membership";
import {m} from "@/paraglide/messages";

export const Route = createFileRoute("/_workspace/_app/workspaces/")({
  // Your workspaces are fetched before the page shows (and on link hover), so it opens whole; a
  // failure is still the page's to show. The hunts coming up (below the list) don't hold it up.
  loader: ({context: {queryClient}}) => {
    void queryClient.prefetchQuery(huntsComingUpQueryOptions());
    return queryClient.prefetchQuery(orpc.me.workspaces.queryOptions());
  },
  pendingComponent: WorkspacesSkeleton,
  component: RouteComponent,
  head: () => ({meta: [{title: m.pub_workspaces_head_title()}]}),
});

type WorkspaceSummary = Awaited<ReturnType<typeof orpc.me.workspaces.call>>[number];

/** Where the hunt is: live, coming up, over, or no dates set (null). */
function huntState({huntStartsAt, huntEndsAt}: WorkspaceSummary, now: number) {
  if (huntStartsAt === null && huntEndsAt === null) return null;
  if (huntEndsAt !== null && now >= huntEndsAt) return "over" as const;
  if (huntStartsAt !== null && now < huntStartsAt) return "upcoming" as const;
  return "live" as const;
}

/** The join form's first field (the header's Join button jumps to it on narrow screens). */
const JOIN_INPUT_ID = "join-workspace-id";

// Live hunts first, then upcoming, then ones without dates, then finished; newest first in each.
const STATE_ORDER = {live: 0, upcoming: 1, none: 2, over: 3};

function HuntStateChip({workspace, now}: {workspace: WorkspaceSummary; now: number}) {
  const state = huntState(workspace, now);
  if (state === "live") {
    return (
      <Chip size="sm" color="success" variant="soft">
        <span className="bg-success size-1.5 rounded-full" aria-hidden="true" />
        <Chip.Label>{m.pub_workspaces_live()}</Chip.Label>
      </Chip>
    );
  }
  if (state === "upcoming" && workspace.huntStartsAt !== null) {
    return (
      <Chip size="sm" variant="soft">
        <Chip.Label>
          {m.pub_workspaces_starts({
            date: new Date(workspace.huntStartsAt).toLocaleDateString(intlLocale(), {
              month: "short",
              day: "numeric",
            }),
          })}
        </Chip.Label>
      </Chip>
    );
  }
  if (state === "over") {
    return (
      <Chip size="sm" variant="soft">
        <Chip.Label>{m.pub_workspaces_hunt_over()}</Chip.Label>
      </Chip>
    );
  }
  return null;
}

/** "Jan 15", with the year when it isn't this one. */
const shortDate = (ms: number) =>
  new Date(ms).toLocaleDateString(intlLocale(), {
    month: "short",
    day: "numeric",
    year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });

/** The hunt's dates and place, when the workspace has them. */
function HuntWhenWhere({workspace}: {workspace: WorkspaceSummary}) {
  const {huntStartsAt: start, huntEndsAt: end, huntLocation: location} = workspace;
  const dates =
    start !== null && end !== null
      ? shortDate(start) === shortDate(end)
        ? shortDate(start)
        : m.pub_workspaces_date_range({start: shortDate(start), end: shortDate(end)})
      : start !== null
        ? m.pub_workspaces_date_from({date: shortDate(start)})
        : end !== null
          ? m.pub_workspaces_date_until({date: shortDate(end)})
          : null;
  if (!dates && !location) return null;
  const isOnline = location !== null && /\bonline\b/i.test(location);
  const PlaceIcon = isOnline ? GlobeIcon : MapPinIcon;
  return (
    <div className="text-muted flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {dates && (
        <span className="flex items-center gap-1">
          <CalendarIcon className="size-3.5" aria-hidden="true" />
          {dates}
        </span>
      )}
      {location && (
        <span className="flex min-w-0 items-center gap-1">
          <PlaceIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{location}</span>
        </span>
      )}
    </div>
  );
}

function WorkspaceCard({workspace, now}: {workspace: WorkspaceSummary; now: number}) {
  return (
    <ItemCard<"a">
      className="hover:bg-default/20 active:bg-default-hover/50 relative w-full overflow-hidden transition-colors"
      render={props => (
        <Link {...props} to="/$workspaceSlug" params={{workspaceSlug: workspace.slug}} />
      )}>
      <ItemCard.Content className="min-w-0 gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ItemCard.Title className="truncate">{workspace.teamName}</ItemCard.Title>
          {workspace.archived ? (
            <Chip size="sm" variant="soft">
              <Chip.Label>{m.pub_workspaces_archived()}</Chip.Label>
            </Chip>
          ) : (
            <HuntStateChip workspace={workspace} now={now} />
          )}
          {workspace.role === "owner" && (
            <Chip size="sm" variant="tertiary">
              <Chip.Label>{m.pub_workspaces_owner()}</Chip.Label>
            </Chip>
          )}
        </div>
        <ItemCard.Description className="truncate">{workspace.eventName}</ItemCard.Description>
        <HuntWhenWhere workspace={workspace} />
        <div className="text-muted flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          {workspace.puzzles > 0 ? (
            <ProgressBar
              aria-label={m.pub_workspaces_progress_label({
                solved: workspace.solved,
                total: workspace.puzzles,
              })}
              value={workspace.solved}
              maxValue={workspace.puzzles}
              size="sm"
              color="success"
              className="flex w-44 items-center gap-2">
              <ProgressBar.Track className="flex-1">
                <ProgressBar.Fill />
              </ProgressBar.Track>
              <span className="tabular-nums">
                {m.pub_workspaces_progress({solved: workspace.solved, total: workspace.puzzles})}
              </span>
            </ProgressBar>
          ) : (
            <span>{m.pub_workspaces_no_puzzles()}</span>
          )}
          <span className="flex items-center gap-1">
            <UsersIcon className="size-3.5" aria-hidden="true" />
            {m.pub_workspaces_member_count({count: workspace.members})}
          </span>
        </div>
      </ItemCard.Content>
      <ItemCard.Action>
        <ChevronRightIcon aria-hidden="true" className="text-muted size-4 rtl:-scale-x-100" />
      </ItemCard.Action>
    </ItemCard>
  );
}

function RouteComponent() {
  const myWorkspaces = useQuery(orpc.me.workspaces.queryOptions());
  const router = useRouter();
  const queryClient = useQueryClient();
  const joinWorkspaceMutation = useMutation(
    orpc.workspaces.join.mutationOptions({
      onSuccess: data => {
        workspaceMembershipChanged(queryClient, data.slug);
        form.reset();
        void router.navigate({to: "/$workspaceSlug", params: {workspaceSlug: data.slug}});
      },
    })
  );
  const form = useAppForm({
    defaultValues: {workspaceSlug: "", password: ""},
    onSubmit: ({value}) => {
      toast.promise(joinWorkspaceMutation.mutateAsync(value), {
        loading: m.pub_join_loading(),
        success: m.pub_join_success(),
        error: (error: unknown) => errorMessage(error, m.pub_join_failed()),
      });
    },
  });
  // Read once per visit: enough for "live" vs "over".
  const [now] = useState(() => Date.now());
  const workspaces = myWorkspaces.data
    ?.map(workspace => ({workspace, rank: STATE_ORDER[huntState(workspace, now) ?? "none"]}))
    .toSorted(
      (a, b) =>
        Number(a.workspace.archived) - Number(b.workspace.archived) ||
        a.rank - b.rank ||
        b.workspace.createdAt - a.workspace.createdAt
    )
    .map(({workspace}) => workspace);
  const hasWorkspaces = (workspaces?.length ?? 0) > 0;
  // Archived workspaces (an owner archived them) stay out of the way unless you ask for them.
  const [showArchived, setShowArchived] = useState(false);
  const archivedCount = workspaces?.filter(w => w.archived).length ?? 0;
  const shown = showArchived ? workspaces : workspaces?.filter(w => !w.archived);

  return (
    <Page
      title={m.pub_nav_my_workspaces()}
      actions={
        <>
          {/* Beside the list on wide screens; below it otherwise, so this jumps to it, once the
              list is long enough to push it out of sight (with a workspace or two the card is
              right there, and the button only repeated it). */}
          {(shown?.length ?? 0) > 2 && (
            <Button
              size="sm"
              variant="secondary"
              className="lg:hidden"
              onPress={() => {
                const input = document.getElementById(JOIN_INPUT_ID);
                input?.scrollIntoView({behavior: "smooth", block: "center"});
                input?.focus({preventScroll: true});
              }}>
              <LogInIcon className="rtl:-scale-x-100" />
              {m.pub_workspaces_join()}
            </Button>
          )}
          <Link
            className={buttonVariants({variant: "primary", size: "sm"})}
            to="/workspaces/create">
            <PlusIcon />
            {m.pub_create_title()}
          </Link>
        </>
      }>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {!workspaces ? (
          <WorkspaceListSkeleton />
        ) : !hasWorkspaces ? (
          <EmptyState className="border-separator flex flex-col items-center gap-3 border border-dashed px-6 py-12 text-center">
            <UsersIcon className="text-muted size-8" aria-hidden="true" />
            <div className="flex flex-col gap-1">
              <p className="text-foreground font-semibold">{m.pub_workspaces_empty_title()}</p>
              <p className="text-muted max-w-sm text-sm">
                <ParaglideMessage
                  message={m.pub_workspaces_empty_text}
                  markup={{strong: ({children}) => <strong>{children}</strong>}}
                />
              </p>
            </div>
            <Link className={buttonVariants({variant: "primary"})} to="/workspaces/create">
              <PlusIcon />
              {m.pub_footer_create_workspace()}
            </Link>
          </EmptyState>
        ) : (
          <div className="flex flex-col items-start gap-2">
            {shown && shown.length > 0 && (
              <ItemCardGroup className="w-full overflow-hidden">
                {shown.map((workspace, i) => (
                  <Fragment key={workspace.slug}>
                    {i > 0 && <Separator />}
                    <WorkspaceCard workspace={workspace} now={now} />
                  </Fragment>
                ))}
              </ItemCardGroup>
            )}
            {archivedCount > 0 && (
              <Button size="sm" variant="ghost" onPress={() => setShowArchived(show => !show)}>
                {showArchived
                  ? m.pub_workspaces_hide_archived()
                  : m.pub_workspaces_view_all({count: workspaces.length})}
              </Button>
            )}
          </div>
        )}
        <Card className="lg:sticky lg:top-4">
          <Card.Header>
            <Card.Title className="flex items-center gap-2">
              <LogInIcon className="text-muted size-4 rtl:-scale-x-100" aria-hidden="true" />
              {m.pub_workspaces_join_card_title()}
            </Card.Title>
          </Card.Header>
          <Card.Content>
            <form.AppForm>
              <form.Form>
                <form.AppField
                  name="workspaceSlug"
                  validators={{
                    onSubmit: z.string().trim().min(1, m.pub_workspaces_slug_required()),
                  }}
                  children={field => (
                    <field.TextField
                      id={JOIN_INPUT_ID}
                      variant="secondary"
                      label={m.pub_create_slug_label()}
                      placeholder="myteam2027"
                      type="text"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                    />
                  )}
                />
                <form.AppField
                  name="password"
                  validators={{onSubmit: z.string().min(1, m.pub_workspaces_password_required())}}
                  children={field => (
                    <field.PasswordField variant="secondary" label={m.pub_join_password_label()} />
                  )}
                />
                <form.SubmitButton fullWidth variant="secondary">
                  <ArrowRightIcon className="rtl:-scale-x-100" />
                  {m.pub_workspaces_join()}
                </form.SubmitButton>
              </form.Form>
            </form.AppForm>
          </Card.Content>
        </Card>
      </div>
      {/* Extra: should it fail, the page is still your workspaces. */}
      <Optional area="hunts coming up">
        <HuntsComingUp />
      </Optional>
    </Page>
  );
}
