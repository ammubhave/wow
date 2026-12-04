import {Button} from "@heroui/react";
import {useState} from "react";

import {authClient} from "@/lib/auth-client";
import {m} from "@/paraglide/messages";

/**
 * While whoever runs WOW is logged in as someone else (see /admin), every page says so, with the
 * way back. Going back is a full page load, so nothing of the other account's stays in this tab.
 */
export function ImpersonationBanner() {
  const {data} = authClient.useSession();
  const [isStopping, setIsStopping] = useState(false);
  if (!data?.session.impersonatedBy) return null;
  return (
    <div
      role="status"
      className="bg-warning text-warning-foreground sticky top-0 z-50 flex items-center justify-center gap-3 px-4 py-1.5 text-sm">
      <span>{m.ca_impersonation_banner({name: data.user.name})}</span>
      <Button
        size="sm"
        variant="secondary"
        isPending={isStopping}
        onPress={async () => {
          setIsStopping(true);
          await authClient.admin.stopImpersonating();
          window.location.assign("/admin");
        }}>
        {m.ca_impersonation_stop()}
      </Button>
    </div>
  );
}
