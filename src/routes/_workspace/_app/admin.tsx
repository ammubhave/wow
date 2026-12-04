import {Button, Card, Input, Label, TextField} from "@heroui/react";
import {useQuery} from "@tanstack/react-query";
import {createFileRoute} from "@tanstack/react-router";
import {useDeferredValue, useState} from "react";
import {toast} from "sonner";
import {cn} from "tailwind-variants";

import {Page, READING_WIDTH} from "@/components/page";
import {authClient} from "@/lib/auth-client";
import {m} from "@/paraglide/messages";

/**
 * "Log in as": for whoever runs WOW (the WOW_ADMIN_USER_IDS secret, see admin() in auth.ts), to
 * see the app as someone who reported a problem. The server refuses everyone else; this page only
 * says so.
 */
export const Route = createFileRoute("/_workspace/_app/admin")({
  component: RouteComponent,
  head: () => ({meta: [{title: m.ca_admin_head_title()}]}),
});

function RouteComponent() {
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search.trim());
  const users = useQuery({
    queryKey: ["admin", "users", query],
    queryFn: async () => {
      const field = query.includes("@") ? "email" : "name";
      const {data, error} = await authClient.admin.listUsers({
        query: {
          limit: 25,
          sortBy: "createdAt",
          sortDirection: "desc",
          ...(query ? {searchValue: query, searchField: field, searchOperator: "contains"} : {}),
        },
      });
      if (error) throw new Error(error.message ?? error.statusText);
      return data.users;
    },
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
  return (
    <Page title={m.ca_admin_title()}>
      <div className={cn(READING_WIDTH, "flex flex-col gap-4")}>
        {users.isError ? (
          <p className="text-muted">{m.ca_admin_not_allowed()}</p>
        ) : (
          <>
            <p className="text-muted text-sm">{m.ca_admin_description()}</p>
            <TextField value={search} onChange={setSearch} autoFocus>
              <Label>{m.ca_admin_search_label()}</Label>
              <Input variant="secondary" />
            </TextField>
            <Card>
              <Card.Content className="divide-separator divide-y p-0">
                {users.data?.length === 0 && (
                  <p className="text-muted p-4 text-sm">{m.ca_admin_no_users()}</p>
                )}
                {users.data?.map(user => (
                  <div key={user.id} className="flex items-center justify-between gap-3 px-4 py-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{user.name}</p>
                      <p className="text-muted truncate text-sm">{user.email}</p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      isPending={pendingId === user.id}
                      isDisabled={pendingId !== null}
                      onPress={() => void logInAs(user.id)}>
                      {m.ca_admin_log_in_as()}
                    </Button>
                  </div>
                ))}
              </Card.Content>
            </Card>
          </>
        )}
      </div>
    </Page>
  );
}
