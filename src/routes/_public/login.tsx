import {Button, Card, linkVariants} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import type {TurnstileInstance} from "@marsidev/react-turnstile";
import {createFileRoute, Link, redirect, useRouter} from "@tanstack/react-router";
import {KeyRoundIcon} from "lucide-react";
import {useEffect, useRef, useState} from "react";

import {
  AuthLayout,
  FormError,
  GoogleButton,
  LastUsedChip,
  OrDivider,
} from "@/components/auth-layout";
import {Captcha, captchaHeaders, captchaPending} from "@/components/captcha";
import {useAppForm} from "@/components/form";
import {AuthSkeleton} from "@/components/page-skeletons";
import {authClient} from "@/lib/auth-client";
import {
  authErrorMessage,
  keepRedirect,
  leavesApp,
  loginSearch,
  socialSignInErrorMessage,
} from "@/lib/auth-helpers";
import {getSession} from "@/lib/session";
import {m} from "@/paraglide/messages";

export const Route = createFileRoute("/_public/login")({
  component: RouteComponent,
  pendingComponent: () => <AuthSkeleton fields={2} buttons={2} hint />,
  head: () => ({meta: [{title: m.pub_login_head_title()}]}),
  validateSearch: loginSearch,
  // Already signed in (e.g. another tab): go where the link was headed.
  beforeLoad: async ({search}) => {
    if (await getSession("signed-out")) {
      throw redirect({href: search.redirectTo, reloadDocument: leavesApp(search.redirectTo)});
    }
  },
});

function RouteComponent() {
  const router = useRouter();
  const searchParams = Route.useSearch();
  // A Google sign-in that failed after the consent screen comes back here with `?error=`.
  const [error, setError] = useState<string | null>(() =>
    searchParams.error ? socialSignInErrorMessage(searchParams.error) : null
  );
  const turnstileRef = useRef<TurnstileInstance>(null);
  // `href`, not `to`: redirectTo may carry a query string and hash (e.g. `?hunt=…`, `?view=chat`).
  const onSignedIn = () =>
    router.navigate({
      href: searchParams.redirectTo,
      reloadDocument: leavesApp(searchParams.redirectTo),
    });

  const form = useAppForm({
    defaultValues: {email: "", password: "", token: ""},
    onSubmit: async ({value}) => {
      // Enter pressed before Turnstile is done (the button waits for it).
      if (captchaPending(value.token)) return;
      setError(null);
      await authClient.signIn.email({
        email: value.email,
        password: value.password,
        fetchOptions: {
          headers: captchaHeaders(value.token),
          onSuccess: onSignedIn,
          onError: context => {
            // The token was spent: wait for the next.
            turnstileRef.current?.reset();
            form.setFieldValue("token", "");
            setError(authErrorMessage(context.error, m.pub_login_failed()));
          },
        },
      });
    },
  });

  const signInWithPasskey = async (autoFill: boolean) => {
    const result = await authClient.signIn.passkey({autoFill});
    if (result.data) await onSignedIn();
    // Autofill is a background offer the user may ignore; only a pressed button reports failure.
    else if (!autoFill && result.error)
      setError(authErrorMessage(result.error, m.pub_login_passkey_failed()));
  };

  // Offer saved passkeys in the email field's autofill, where the browser supports it.
  useEffect(() => {
    const offerPasskeys = async () => {
      // In-app browsers (e.g. Facebook's on Android) have no WebAuthn at all: bare
      // `PublicKeyCredential` would throw a ReferenceError there.
      if (await window.PublicKeyCredential?.isConditionalMediationAvailable?.()) {
        await signInWithPasskey(true);
      }
    };
    void offerPasskeys();
    // Runs once: the browser keeps the autofill request open until it's used.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <AuthLayout>
      <Card>
        <Card.Header>
          <Card.Title className="text-lg font-semibold">{m.pub_login_title()}</Card.Title>
          <Card.Description>{m.pub_login_description()}</Card.Description>
        </Card.Header>
        <Card.Content className="gap-4">
          <div className="flex flex-col gap-2">
            <GoogleButton callbackURL={searchParams.redirectTo} label={m.pub_login_google()} />
            <Button
              variant="tertiary"
              fullWidth
              className="relative"
              onPress={() => void signInWithPasskey(false)}>
              <KeyRoundIcon />
              {m.pub_login_passkey()}
              <LastUsedChip method="passkey" />
            </Button>
          </div>
          <OrDivider>{m.pub_auth_or_with_email()}</OrDivider>
          <form.AppForm>
            <form.Form onChange={() => setError(null)}>
              <form.AppField name="email">
                {field => (
                  <field.TextField
                    variant="secondary"
                    label={m.pub_auth_email_label()}
                    type="email"
                    // "webauthn" lets the browser list saved passkeys in this field's autofill.
                    autoComplete="username webauthn"
                    autoFocus
                  />
                )}
              </form.AppField>
              <form.AppField name="password">
                {field => (
                  <field.PasswordField
                    variant="secondary"
                    label={m.pub_auth_password_label()}
                    autoComplete="current-password"
                    description={
                      <Link
                        className={linkVariants().base({className: "ms-auto table"})}
                        to="/forgot-password">
                        {m.pub_login_forgot_password()}
                      </Link>
                    }
                  />
                )}
              </form.AppField>
              <Captcha ref={turnstileRef} onToken={token => form.setFieldValue("token", token)} />
              <FormError error={error} />
            </form.Form>
          </form.AppForm>
        </Card.Content>
        <Card.Footer className="mt-4 flex-col gap-2">
          <form.AppForm>
            <form.Subscribe selector={state => state.values.token}>
              {token => (
                <form.SubmitButton
                  fullWidth
                  className="relative"
                  isDisabled={captchaPending(token)}>
                  {m.pub_nav_log_in()}
                  <LastUsedChip method="email" />
                </form.SubmitButton>
              )}
            </form.Subscribe>
          </form.AppForm>
          <p className="text-muted text-center text-xs/relaxed">
            <ParaglideMessage
              message={m.pub_login_new_to_wow}
              markup={{
                link: ({children}) => (
                  <Link
                    className={linkVariants().base()}
                    to="/signup"
                    search={keepRedirect(searchParams.redirectTo)}>
                    {children}
                  </Link>
                ),
              }}
            />
          </p>
        </Card.Footer>
      </Card>
    </AuthLayout>
  );
}
