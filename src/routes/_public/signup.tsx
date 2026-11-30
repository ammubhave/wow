import {Card, linkVariants} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import type {TurnstileInstance} from "@marsidev/react-turnstile";
import {createFileRoute, Link, redirect, useRouter} from "@tanstack/react-router";
import {useRef, useState} from "react";
import {toast} from "sonner";
import {z} from "zod";

import {AuthLayout, FormError, GoogleButton, OrDivider} from "@/components/auth-layout";
import {Captcha, captchaHeaders, captchaPending} from "@/components/captcha";
import {useAppForm} from "@/components/form";
import {AuthSkeleton} from "@/components/page-skeletons";
import {authClient} from "@/lib/auth-client";
import {authErrorMessage, keepRedirect, leavesApp, redirectToSearch} from "@/lib/auth-helpers";
import {getSession} from "@/lib/session";
import {normalizeUserName, userNameField} from "@/lib/user-name";
import {m} from "@/paraglide/messages";

export const Route = createFileRoute("/_public/signup")({
  component: RouteComponent,
  pendingComponent: () => <AuthSkeleton fields={3} buttons={1} />,
  head: () => ({meta: [{title: m.pub_signup_head_title()}]}),
  validateSearch: redirectToSearch,
  beforeLoad: async ({search}) => {
    if (await getSession("signed-out")) {
      throw redirect({href: search.redirectTo, reloadDocument: leavesApp(search.redirectTo)});
    }
  },
});

function RouteComponent() {
  const router = useRouter();
  // Where the visitor was headed (e.g. a teammate's workspace link) before being asked to sign up.
  const {redirectTo} = Route.useSearch();
  const [error, setError] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileInstance>(null);
  const form = useAppForm({
    defaultValues: {name: "", email: "", password: "", token: ""},
    onSubmit: async ({value}) => {
      // Enter pressed before Turnstile is done (the button waits for it).
      if (captchaPending(value.token)) return;
      setError(null);
      await authClient.signUp.email({
        name: normalizeUserName(value.name),
        email: value.email,
        password: value.password,
        notificationsDisabled: false,
        fetchOptions: {
          headers: captchaHeaders(value.token),
          // Sign-up also signs in, so go straight on to where they were headed.
          onSuccess: async () => {
            toast.success(m.pub_signup_welcome());
            await router.navigate({href: redirectTo, reloadDocument: leavesApp(redirectTo)});
          },
          onError: context => {
            // The token was spent: wait for the next.
            turnstileRef.current?.reset();
            form.setFieldValue("token", "");
            setError(authErrorMessage(context.error, m.pub_signup_failed()));
          },
        },
      });
    },
  });
  return (
    <AuthLayout>
      <Card>
        <Card.Header>
          <Card.Title className="text-lg font-semibold">{m.pub_signup_title()}</Card.Title>
          <Card.Description>{m.pub_signup_description()}</Card.Description>
        </Card.Header>
        <Card.Content className="gap-4">
          <GoogleButton callbackURL={redirectTo} label={m.pub_signup_google()} />
          <OrDivider>{m.pub_auth_or_with_email()}</OrDivider>
          <form.AppForm>
            <form.Form onChange={() => setError(null)}>
              <form.AppField name="name" validators={{onSubmit: userNameField}}>
                {field => (
                  <field.TextField
                    variant="secondary"
                    label={m.pub_signup_name_label()}
                    description={m.pub_signup_name_description()}
                    autoComplete="name"
                    autoFocus
                  />
                )}
              </form.AppField>
              <form.AppField
                name="email"
                validators={{onSubmit: z.email(m.pub_auth_email_invalid())}}>
                {field => (
                  <field.TextField
                    variant="secondary"
                    label={m.pub_auth_email_label()}
                    description={m.pub_signup_email_description()}
                    type="email"
                    autoComplete="email"
                  />
                )}
              </form.AppField>
              <form.AppField
                name="password"
                validators={{onSubmit: z.string().min(8, m.pub_auth_password_too_short())}}>
                {field => (
                  <field.PasswordField
                    variant="secondary"
                    label={m.pub_auth_password_label()}
                    description={m.pub_auth_password_description()}
                    autoComplete="new-password"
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
                <form.SubmitButton fullWidth isDisabled={captchaPending(token)}>
                  {m.pub_signup_submit()}
                </form.SubmitButton>
              )}
            </form.Subscribe>
          </form.AppForm>
          <p className="text-muted text-center text-xs/relaxed">
            <ParaglideMessage
              message={m.pub_signup_have_account}
              markup={{
                link: ({children}) => (
                  <Link
                    className={linkVariants().base()}
                    to="/login"
                    search={keepRedirect(redirectTo)}>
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
