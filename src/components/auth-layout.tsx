import {Alert, Button, buttonVariants, Chip} from "@heroui/react";
import {Link} from "@tanstack/react-router";
import {ArrowLeftIcon} from "lucide-react";
import {useState} from "react";
import {toast} from "sonner";

import {authClient} from "@/lib/auth-client";
import {useHideSupportButton} from "@/lib/help-chat";
import {m} from "@/paraglide/messages";

import {LetterGlitch} from "./letter-glitch";

/** The shared frame for login, signup and password pages: the letter field behind the card. */
export function AuthLayout({children}: {children: React.ReactNode}) {
  useHideSupportButton();
  return (
    <div className="relative flex w-full flex-1 flex-col items-center justify-center">
      <LetterGlitch />
      <div className="relative w-full max-w-sm">{children}</div>
    </div>
  );
}

/**
 * "Last used" on the sign-in method this browser used last time. Pinned to the button's end so the
 * label stays centred like its neighbours; the button needs `relative`.
 */
export function LastUsedChip({method}: {method: string}) {
  const [isLast] = useState(() => authClient.isLastUsedLoginMethod(method));
  if (!isLast) return null;
  return (
    <Chip size="sm" variant="soft" color="accent" className="absolute end-3">
      {m.pub_auth_last_used()}
    </Chip>
  );
}

export function GoogleButton({callbackURL, label}: {callbackURL: string; label: string}) {
  const signIn = async () => {
    const {error} = await authClient.signIn.social({
      provider: "google",
      callbackURL,
      // Failures after Google's consent screen (e.g. an existing password account with this
      // email) come back to the login page, which explains them, instead of better-auth's bare
      // error page.
      errorCallbackURL:
        callbackURL === "/workspaces"
          ? "/login"
          : `/login?${new URLSearchParams({redirectTo: callbackURL})}`,
    });
    if (error) toast.error(error.message ?? m.pub_auth_google_failed());
  };
  return (
    <Button variant="tertiary" fullWidth className="relative" onPress={() => void signIn()}>
      <GoogleLogo />
      {label}
      <LastUsedChip method="google" />
    </Button>
  );
}

export function GoogleLogo() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      focusable="false"
      height="16"
      viewBox="0 0 16 16"
      width="16">
      <path
        d="M5.877 1.46a6.921 6.921 0 0 0 .474 13.224c1.159.3 2.373.312 3.539.038a6.248 6.248 0 0 0 2.833-1.472 6.28 6.28 0 0 0 1.75-2.872 8.125 8.125 0 0 0 .176-3.673h-6.51v2.7h3.77a3.25 3.25 0 0 1-1.385 2.136c-.46.304-.98.509-1.523.601a4.517 4.517 0 0 1-1.652 0 4.068 4.068 0 0 1-1.537-.67 4.299 4.299 0 0 1-1.586-2.124 4.189 4.189 0 0 1 0-2.694c.208-.613.551-1.17 1.005-1.631a4.066 4.066 0 0 1 4.096-1.07c.558.172 1.07.471 1.492.875.425-.423.849-.847 1.273-1.272.218-.228.457-.446.672-.68a6.693 6.693 0 0 0-2.227-1.374 7 7 0 0 0-4.66-.042Z"
        fill="#fff"
      />
      <path
        d="M5.877 1.46a7 7 0 0 1 4.66.04c.826.31 1.582.78 2.226 1.381-.219.234-.45.453-.672.68l-1.272 1.267a3.752 3.752 0 0 0-1.492-.875 4.066 4.066 0 0 0-4.098 1.065A4.293 4.293 0 0 0 4.225 6.65L1.958 4.894A6.949 6.949 0 0 1 5.877 1.46Z"
        fill="#E33629"
      />
      <path
        d="M1.356 6.633a6.89 6.89 0 0 1 .602-1.74l2.267 1.76a4.19 4.19 0 0 0 0 2.694c-.755.584-1.511 1.17-2.267 1.76a6.927 6.927 0 0 1-.602-4.474Z"
        fill="#F8BD00"
      />
      <path
        d="M8.139 6.704h6.51a8.127 8.127 0 0 1-.176 3.673 6.283 6.283 0 0 1-1.75 2.872c-.732-.571-1.467-1.138-2.199-1.709a3.25 3.25 0 0 0 1.385-2.137h-3.77v-2.7Z"
        fill="#587DBD"
      />
      <path
        d="M1.957 11.106a539.69 539.69 0 0 0 2.267-1.759 4.298 4.298 0 0 0 1.588 2.125c.462.326.987.552 1.54.665a4.517 4.517 0 0 0 1.652 0 3.96 3.96 0 0 0 1.524-.602c.731.57 1.466 1.137 2.198 1.708a6.25 6.25 0 0 1-2.833 1.474 7.394 7.394 0 0 1-3.54-.039 6.967 6.967 0 0 1-4.397-3.572Z"
        fill="#319F43"
      />
    </svg>
  );
}

/** "Or continue with"-style divider between sign-in methods. */
export function OrDivider({children}: {children: React.ReactNode}) {
  return (
    <div className="flex items-center gap-3">
      <div className="bg-separator h-px flex-1" />
      <span className="text-muted text-xs">{children}</span>
      <div className="bg-separator h-px flex-1" />
    </div>
  );
}

/** A form's error, shown in place next to the fields rather than as a passing toast. */
export function FormError({error}: {error: string | null}) {
  if (!error) return null;
  return (
    <Alert status="danger">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>{error}</Alert.Title>
      </Alert.Content>
    </Alert>
  );
}

/** "Back to log in", above a card. */
export function BackToLogin() {
  return (
    <Link to="/login" className={buttonVariants({variant: "ghost", size: "sm", className: "mb-2"})}>
      <ArrowLeftIcon className="rtl:-scale-x-100" aria-hidden="true" />
      {m.pub_auth_back_to_login()}
    </Link>
  );
}
