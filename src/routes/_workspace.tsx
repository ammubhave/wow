import {createFileRoute, Outlet, redirect} from "@tanstack/react-router";

import {ChildSkeleton} from "@/components/page-skeletons";
import {useHideSupportButton} from "@/lib/help-chat";
import {getSession} from "@/lib/session";
import {signedIn} from "@/lib/signed-out";

export const Route = createFileRoute("/_workspace")({
  component: RouteComponent,
  // Only waits on the network when the tab doesn't already know you're signed in (a fresh load,
  // or just after signing in), so moving between pages doesn't.
  loader: async ({location}) => {
    const session = await getSession("signed-in");
    if (!session) throw redirect({to: "/login", search: {redirectTo: location.href}});
    signedIn();
  },
  // A fresh load waits here first: show the skeleton of the page being opened, in this layout.
  pendingComponent: () => (
    <div className="flex min-h-dvh flex-col">
      <ChildSkeleton from="/_workspace" />
    </div>
  ),
});

// PostHog learns who is signed in from PostHogIdentity, on every page (src/routes/__root.tsx).
function RouteComponent() {
  // No floating support button over the work; Support & feedback in the account menu opens it.
  useHideSupportButton();
  return (
    <div className="flex min-h-dvh flex-col">
      <Outlet />
    </div>
  );
}
