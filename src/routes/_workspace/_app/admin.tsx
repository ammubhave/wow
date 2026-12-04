import {DataGrid, type DataGridColumn} from "@heroui-pro/react";
import {
  Avatar,
  Button,
  Chip,
  ComboBox,
  Input,
  Label,
  ListBox,
  type SortDescriptor,
  SearchField,
  Tooltip,
} from "@heroui/react";
import {keepPreviousData, useQuery} from "@tanstack/react-query";
import {createFileRoute, Link, useNavigate} from "@tanstack/react-router";
import {ChevronLeftIcon, ChevronRightIcon} from "lucide-react";
import {useDeferredValue, useEffect, useState} from "react";
import {toast} from "sonner";
import {z} from "zod";

import {Page} from "@/components/page";
import {authClient} from "@/lib/auth-client";
import {orpc} from "@/lib/orpc";
import {m} from "@/paraglide/messages";
import type {RouterOutputs} from "@/server/router";

const PAGE_SIZE = 25;
const SORTS = ["name", "email", "createdAt", "lastActiveAt", "workspaceCount"] as const;

/**
 * Everyone's accounts, for whoever runs WOW (the ADMIN_USER_IDS secret, see admin() in auth.ts):
 * who's in which workspace, who's been around lately, and "Log in as" to see the app as someone
 * who reported a problem. The server refuses everyone else; this page only says so. The search,
 * workspace, page and sort live in the URL, so a view can be reloaded or shared between admins.
 */
export const Route = createFileRoute("/_workspace/_app/admin")({
  validateSearch: z.object({
    q: z.string().optional(),
    workspace: z.string().optional(),
    page: z.number().int().min(0).optional(),
    sort: z.enum(SORTS).optional(),
    dir: z.enum(["ascending", "descending"]).optional(),
  }),
  component: RouteComponent,
  head: () => ({meta: [{title: m.ca_admin_head_title()}]}),
});

type AdminUser = RouterOutputs["admin"]["users"]["users"][number];

const dateFormat = new Intl.DateTimeFormat(undefined, {dateStyle: "medium"});
const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

function RouteComponent() {
  const search = Route.useSearch();
  const navigate = useNavigate({from: Route.fullPath});
  const page = search.page ?? 0;
  const sortDescriptor: SortDescriptor = {
    column: search.sort ?? "lastActiveAt",
    direction: search.dir ?? "descending",
  };
  const setSearch = (next: Partial<typeof search>) =>
    void navigate({search: prev => ({...prev, ...next}), replace: true});

  // Typing updates the box at once and the URL (and the query) a beat later.
  const [text, setText] = useState(search.q ?? "");
  const deferredText = useDeferredValue(text.trim());
  useEffect(() => {
    if (deferredText !== (search.q ?? ""))
      setSearch({q: deferredText || undefined, page: undefined});
    // setSearch is a fresh function each render; only the text matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deferredText]);

  const workspaces = useQuery({...orpc.admin.workspaces.queryOptions(), retry: false});
  const users = useQuery({
    ...orpc.admin.users.queryOptions({
      input: {
        search: search.q ?? "",
        workspaceId: search.workspace ?? null,
        page,
        pageSize: PAGE_SIZE,
        sortBy: search.sort ?? "lastActiveAt",
        sortDirection: search.dir ?? "descending",
      },
    }),
    placeholderData: keepPreviousData,
    retry: false,
  });

  const [pendingId, setPendingId] = useState<string | null>(null);
  const logInAs = async (userId: string) => {
    setPendingId(userId);
    const {error} = await authClient.admin.impersonateUser({userId});
    if (error) {
      setPendingId(null);
      toast.error(error.message ?? m.ca_admin_failed());
      return;
    }
    // A full page load, so nothing of your own account's stays in this tab.
    window.location.assign("/workspaces");
  };

  if (users.isError || workspaces.isError) {
    return (
      <Page title={m.ca_admin_title()}>
        <p className="text-muted">{m.ca_admin_not_allowed()}</p>
      </Page>
    );
  }

  const total = users.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const from = total === 0 ? 0 : page * PAGE_SIZE + 1;
  const to = Math.min(total, (page + 1) * PAGE_SIZE);

  const columns: DataGridColumn<AdminUser>[] = [
    {
      id: "name",
      header: m.ca_admin_col_user(),
      isRowHeader: true,
      allowsSorting: true,
      minWidth: 220,
      cell: user => (
        <div className="flex min-w-0 items-center gap-3">
          <Avatar size="sm">
            {user.image && <Avatar.Image src={user.image} alt="" />}
            <Avatar.Fallback>{initials(user.name)}</Avatar.Fallback>
          </Avatar>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate font-medium">{user.name}</span>
              {user.isAdmin && (
                <Chip size="sm" variant="soft" color="accent">
                  <Chip.Label>{m.ca_admin_badge()}</Chip.Label>
                </Chip>
              )}
              {user.banned && (
                <Chip size="sm" variant="soft" color="danger">
                  <Chip.Label>{m.ca_admin_banned()}</Chip.Label>
                </Chip>
              )}
            </div>
            <p className="text-muted truncate text-sm">{user.email}</p>
          </div>
        </div>
      ),
    },
    {
      id: "workspaceCount",
      header: m.ca_admin_col_workspaces(),
      allowsSorting: true,
      minWidth: 200,
      cell: user =>
        user.workspaces.length === 0 ? (
          <span className="text-muted text-sm">—</span>
        ) : (
          <div className="flex flex-wrap gap-1">
            {user.workspaces.slice(0, 3).map(workspace => (
              <Link
                key={workspace.id}
                to="/admin"
                search={prev => ({...prev, workspace: workspace.id, page: undefined})}
                title={workspace.slug}>
                <Chip size="sm" variant="secondary">
                  <Chip.Label>{workspace.teamName ?? workspace.name}</Chip.Label>
                </Chip>
              </Link>
            ))}
            {user.workspaces.length > 3 && (
              <Tooltip delay={200}>
                <Tooltip.Trigger>
                  <Chip size="sm" variant="tertiary">
                    <Chip.Label>
                      {m.ca_admin_more_workspaces({count: user.workspaces.length - 3})}
                    </Chip.Label>
                  </Chip>
                </Tooltip.Trigger>
                <Tooltip.Content>
                  {user.workspaces
                    .slice(3)
                    .map(workspace => workspace.teamName ?? workspace.name)
                    .join(", ")}
                </Tooltip.Content>
              </Tooltip>
            )}
          </div>
        ),
    },
    {
      id: "lastActiveAt",
      header: m.ca_admin_col_last_active(),
      allowsSorting: true,
      width: 180,
      cell: user =>
        user.lastActiveAt ? (
          <span className="text-sm">{dateTimeFormat.format(user.lastActiveAt)}</span>
        ) : (
          <span className="text-muted text-sm">{m.ca_admin_never()}</span>
        ),
    },
    {
      id: "createdAt",
      header: m.ca_admin_col_joined(),
      allowsSorting: true,
      width: 130,
      cell: user => <span className="text-sm">{dateFormat.format(user.createdAt)}</span>,
    },
    {
      id: "actions",
      header: <span className="sr-only">{m.ca_admin_col_actions()}</span>,
      align: "end",
      width: 120,
      cell: user => (
        <Button
          size="sm"
          variant="secondary"
          isPending={pendingId === user.id}
          // Admins can't log in as each other (allowImpersonatingAdmins in auth.ts).
          isDisabled={pendingId !== null || user.isAdmin}
          onPress={() => void logInAs(user.id)}>
          {m.ca_admin_log_in_as()}
        </Button>
      ),
    },
  ];

  return (
    <Page title={m.ca_admin_title()} className="max-w-7xl">
      <p className="text-muted -mt-3 text-sm">{m.ca_admin_description()}</p>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <SearchField className="w-full sm:max-w-sm" value={text} onChange={setText} autoFocus>
          <Label>{m.ca_admin_search_label()}</Label>
          <SearchField.Group>
            <SearchField.SearchIcon />
            <SearchField.Input placeholder={m.ca_admin_search_placeholder()} />
            <SearchField.ClearButton />
          </SearchField.Group>
        </SearchField>
        <WorkspaceFilter
          key={`${search.workspace ?? ""}:${workspaces.data?.length ?? 0}`}
          workspaces={workspaces.data ?? []}
          selected={search.workspace ?? null}
          onChange={workspace => setSearch({workspace: workspace ?? undefined, page: undefined})}
        />
      </div>
      <DataGrid
        aria-label={m.ca_admin_title()}
        data={users.data?.users ?? []}
        columns={columns}
        getRowId={user => user.id}
        sortDescriptor={sortDescriptor}
        onSortChange={descriptor =>
          setSearch({
            sort: SORTS.find(sort => sort === descriptor.column),
            dir: descriptor.direction,
            page: undefined,
          })
        }
        contentClassName="min-w-[860px]"
        className={users.isPlaceholderData ? "opacity-60 transition-opacity" : undefined}
        renderEmptyState={() => (
          <p className="text-muted p-6 text-center text-sm">
            {users.isPending ? m.ca_admin_loading() : m.ca_admin_no_users()}
          </p>
        )}
        footerClassName="justify-between gap-3 px-3 py-2"
        footer={
          <>
            <span className="text-muted text-sm" aria-live="polite">
              {m.ca_admin_page_summary({from, to, total})}
            </span>
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                isIconOnly
                aria-label={m.ca_admin_previous_page()}
                isDisabled={page === 0}
                onPress={() => setSearch({page: page - 1 || undefined})}>
                <ChevronLeftIcon />
              </Button>
              <span className="text-sm tabular-nums">
                {m.ca_admin_page_of({page: page + 1, pages: pageCount})}
              </span>
              <Button
                size="sm"
                variant="ghost"
                isIconOnly
                aria-label={m.ca_admin_next_page()}
                isDisabled={page + 1 >= pageCount}
                onPress={() => setSearch({page: page + 1})}>
                <ChevronRightIcon />
              </Button>
            </div>
          </>
        }
      />
    </Page>
  );
}

type AdminWorkspace = RouterOutputs["admin"]["workspaces"][number];

/** Narrows the table to one workspace's members; clearing the box shows everyone again. */
function WorkspaceFilter({
  workspaces,
  selected,
  onChange,
}: {
  workspaces: AdminWorkspace[];
  selected: string | null;
  onChange: (workspaceId: string | null) => void;
}) {
  const label = (workspace: AdminWorkspace) => workspace.teamName ?? workspace.name;
  const current = workspaces.find(workspace => workspace.id === selected);
  // Starts from the chosen workspace's name; the parent remounts this (key) when that changes.
  const [inputValue, setInputValue] = useState(current ? label(current) : "");
  const query = inputValue.trim().toLowerCase();
  const items =
    current && inputValue === label(current)
      ? workspaces
      : workspaces.filter(workspace =>
          `${label(workspace)} ${workspace.slug}`.toLowerCase().includes(query)
        );
  return (
    <ComboBox
      className="w-full sm:max-w-xs"
      menuTrigger="focus"
      selectedKey={selected}
      inputValue={inputValue}
      onInputChange={value => {
        setInputValue(value);
        if (value === "" && selected) onChange(null);
      }}
      onSelectionChange={key => {
        if (key !== null) onChange(String(key));
      }}
      items={items}>
      <Label>{m.ca_admin_workspace_label()}</Label>
      <ComboBox.InputGroup>
        <Input placeholder={m.ca_admin_workspace_placeholder()} />
        <ComboBox.Trigger />
      </ComboBox.InputGroup>
      <ComboBox.Popover>
        <ListBox>
          {(workspace: AdminWorkspace) => (
            <ListBox.Item id={workspace.id} textValue={label(workspace)}>
              <div className="flex min-w-0 flex-col">
                <span className="truncate">
                  {label(workspace)}
                  {workspace.archived && (
                    <span className="text-muted"> · {m.ca_admin_archived()}</span>
                  )}
                </span>
                <span className="text-muted truncate text-xs">
                  {m.ca_admin_workspace_detail({slug: workspace.slug, count: workspace.members})}
                </span>
              </div>
            </ListBox.Item>
          )}
        </ListBox>
      </ComboBox.Popover>
    </ComboBox>
  );
}

/** "Molly Bosworth" → "MB", for someone without a picture. */
const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(word => word[0]?.toUpperCase() ?? "")
    .join("") || "?";
