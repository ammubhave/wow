import {useEffect, useRef} from "react";
import {toast} from "sonner";
import {z} from "zod";

/**
 * The search params of a page an OAuth callback (src/routes/api/oauth.*.ts) sends the owner back
 * to: on failure it adds `error_message`, already in their language.
 */
export const oauthErrorSearch = z.object({error_message: z.string().optional()});

/**
 * Shows the OAuth callback's error once, then drops it from the URL (so reloading or sharing the
 * page doesn't show it again). `clear` replaces the URL without `error_message`.
 */
export function useOAuthErrorToast(errorMessage: string | undefined, clear: () => void) {
  // The message last shown, so a second run of this effect (React's strict mode, before the URL
  // has changed) doesn't show it twice.
  const shown = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!errorMessage) {
      shown.current = undefined;
      return;
    }
    if (shown.current !== errorMessage) toast.error(errorMessage);
    shown.current = errorMessage;
    clear();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `clear` is new each render.
  }, [errorMessage]);
}
