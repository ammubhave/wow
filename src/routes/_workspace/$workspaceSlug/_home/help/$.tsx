import {createFileRoute} from "@tanstack/react-router";

import {DocsSkeleton} from "@/components/page-skeletons";
import {DocsShell} from "@/docs/components/docs-shell";
import {findDoc, preloadDoc} from "@/docs/registry";
import {m} from "@/paraglide/messages";

export const Route = createFileRoute("/_workspace/$workspaceSlug/_home/help/$")({
  // The page's text loads with the route (and on link hover), so it opens whole.
  loader: async ({params}) => {
    const page = findDoc(params._splat ?? "");
    if (page) await preloadDoc(page.slug);
  },
  pendingComponent: DocsSkeleton,
  component: RouteComponent,
  head: ({params}) => ({
    meta: [
      {
        title: m.ws_help_page_head_title({
          page: findDoc(params._splat ?? "")?.title ?? m.ws_help_not_found(),
        }),
      },
    ],
  }),
});

function RouteComponent() {
  const {workspaceSlug, _splat} = Route.useParams();
  return <DocsShell base={`/${workspaceSlug}/help`} slug={_splat ?? ""} />;
}
