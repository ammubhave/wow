import {createFileRoute, redirect} from "@tanstack/react-router";

/**
 * The old "Set up your workspace" page: setup now happens on the new workspace's board (its empty
 * state), so this address just goes there, for links and bookmarks made before.
 */
export const Route = createFileRoute("/_workspace/_app/workspaces/create/$workspaceSlug")({
  beforeLoad: ({params}) => {
    throw redirect({to: "/$workspaceSlug", params: {workspaceSlug: params.workspaceSlug}});
  },
});
