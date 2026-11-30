import {Turnstile, type TurnstileInstance} from "@marsidev/react-turnstile";
import {type Ref, useState} from "react";

import {useTheme} from "@/components/theme-provider";
import {getLocale} from "@/paraglide/runtime";

/**
 * Turnstile is optional: when `VITE_PUBLIC_TURNSTILE_SITE_KEY` is unset (e.g. local dev) the widget
 * isn't rendered and no captcha header is sent. The server only enables its captcha plugin when
 * `TURNSTILE_SECRET_KEY` is set, so leave both unset to disable captcha entirely.
 */
const siteKey: string | undefined = import.meta.env.VITE_PUBLIC_TURNSTILE_SITE_KEY || undefined;

/**
 * Turnstile's language for the app's: the same as the rest of the page, not the browser's (which
 * Turnstile's "auto" would use). Chinese is Simplified (zh-CN); any other code Turnstile supports
 * passes as is (its list: developers.cloudflare.com/turnstile/reference/supported-languages).
 */
const TURNSTILE_LANGUAGE: Record<string, string> = {zh: "zh-CN"};
const turnstileLanguage = () => TURNSTILE_LANGUAGE[getLocale()] ?? getLocale();

export function captchaHeaders(token: string): Record<string, string> | undefined {
  return siteKey && token ? {"x-captcha-response": token} : undefined;
}

/**
 * The "token" a form gets when Turnstile itself fails (it couldn't load, or can't decide): the form
 * may send then, and the server's refusal says to try again, rather than a button that never
 * comes on.
 */
const TURNSTILE_FAILED = "turnstile-failed";

/**
 * Whether a form must wait for Turnstile before sending: it's on and has no token yet. A token
 * works once, so after a failed try the form resets the widget and clears its token, and waits
 * for the next.
 */
export const captchaPending = (token: string) => Boolean(siteKey) && !token;

export function Captcha({
  ref,
  onToken,
}: {
  ref?: Ref<TurnstileInstance | null>;
  onToken: (token: string) => void;
}) {
  const {theme} = useTheme();
  // Invisible until Cloudflare asks for a click; until then, collapse it so the form's gap
  // doesn't leave an empty row where it sits.
  const [isInteractive, setIsInteractive] = useState(false);
  if (!siteKey) return null;
  return (
    <Turnstile
      className={isInteractive ? undefined : "-mt-4 h-0 overflow-hidden"}
      onBeforeInteractive={() => setIsInteractive(true)}
      onAfterInteractive={() => setIsInteractive(false)}
      ref={ref}
      siteKey={siteKey}
      // "interaction-only": the check runs invisibly and the widget only appears on the rare
      // occasion Cloudflare needs the visitor to click it.
      options={{
        theme: theme === "system" ? "auto" : theme,
        size: "flexible",
        appearance: "interaction-only",
        language: turnstileLanguage(),
      }}
      onSuccess={onToken}
      onExpire={() => onToken("")}
      onError={() => onToken(TURNSTILE_FAILED)}
    />
  );
}
