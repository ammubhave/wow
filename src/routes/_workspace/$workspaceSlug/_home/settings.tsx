import {Tabs} from "@heroui/react";
import {createFileRoute, Outlet, useChildMatches} from "@tanstack/react-router";
import {useMediaQuery} from "usehooks-ts";

import {Page} from "@/components/page";
import {SettingsSkeleton} from "@/components/page-skeletons";

export const Route = createFileRoute("/_workspace/$workspaceSlug/_home/settings")({
  component: RouteComponent,
  pendingComponent: SettingsSkeleton,
  head: () => ({meta: [{title: "Workspace settings | WOW"}]}),
});

function RouteComponent() {
  const {workspaceSlug} = Route.useParams();
  const childMatches = useChildMatches();
  const match = childMatches[0]!;
  // Side tabs on wider screens (filling their column, labels on the left like a nav list); a row of
  // tabs above the content on phones.
  const isWide = useMediaQuery("(min-width: 768px)");
  return (
    <Page title="Workspace settings">
      <div className="grid items-start gap-6 md:grid-cols-[11rem_minmax(0,1fr)]">
        <Tabs
          orientation={isWide ? "vertical" : "horizontal"}
          align={isWide ? "start" : undefined}
          selectedKey={match.routeId}>
          <Tabs.ListContainer className="md:flex-1">
            <Tabs.List aria-label="Workspace settings" className="md:w-full">
              <Tabs.Tab
                id="/_workspace/$workspaceSlug/_home/settings/"
                href={`/${workspaceSlug}/settings`}>
                General
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab
                id="/_workspace/$workspaceSlug/_home/settings/members"
                href={`/${workspaceSlug}/settings/members`}>
                Members
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab
                id="/_workspace/$workspaceSlug/_home/settings/administration"
                href={`/${workspaceSlug}/settings/administration`}>
                Administration
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>
        {/* min-w-0: a grid item otherwise grows to its widest content, past the screen. */}
        <div className="flex min-w-0 flex-col gap-4">
          <Outlet />
        </div>
      </div>
    </Page>
  );
}
