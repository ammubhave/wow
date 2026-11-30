import {Card} from "@heroui/react";
import type {TurnstileInstance} from "@marsidev/react-turnstile";
import {createFileRoute, redirect, useRouter} from "@tanstack/react-router";
import {useRef, useState} from "react";

import {AuthLayout, BackToLogin, FormError} from "@/components/auth-layout";
import {Captcha, captchaHeaders, captchaPending} from "@/components/captcha";
import {useAppForm} from "@/components/form";
import {AuthSkeleton} from "@/components/page-skeletons";
import {authClient} from "@/lib/auth-client";
import {authErrorMessage} from "@/lib/auth-helpers";
import {getSession} from "@/lib/session";
import {m} from "@/paraglide/messages";

export const Route = createFileRoute("/_public/forgot-password")({
  component: RouteComponent,
  pendingComponent: () => <AuthSkeleton fields={1} buttons={0} />,
  head: () => ({meta: [{title: m.pub_forgot_head_title()}]}),
  loader: async () => {
    const session = await getSession("signed-out");
    if (session) throw redirect({to: "/workspaces"});
  },
});

function RouteComponent() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileInstance>(null);
  const form = useAppForm({
    defaultValues: {email: "", token: ""},
    onSubmit: async ({value}) => {
      // Enter pressed before Turnstile is done (the button waits for it).
      if (captchaPending(value.token)) return;
      setError(null);
      await authClient.requestPasswordReset({
        email: value.email,
        redirectTo: "/reset-password",
        fetchOptions: {
          headers: captchaHeaders(value.token),
          onSuccess: async () => {
            await router.navigate({to: "/forgot-password-check-email"});
          },
          onError: context => {
            // The token was spent: wait for the next.
            turnstileRef.current?.reset();
            form.setFieldValue("token", "");
            setError(authErrorMessage(context.error, m.pub_forgot_failed()));
          },
        },
      });
    },
  });
  return (
    <AuthLayout>
      <BackToLogin />
      <Card>
        <Card.Header>
          <Card.Title className="text-lg font-semibold">{m.pub_forgot_title()}</Card.Title>
          <Card.Description>{m.pub_forgot_description()}</Card.Description>
        </Card.Header>
        <Card.Content>
          <form.AppForm>
            <form.Form onChange={() => setError(null)}>
              <form.AppField name="email">
                {field => (
                  <field.TextField
                    variant="secondary"
                    label={m.pub_auth_email_label()}
                    type="email"
                    autoComplete="email"
                    autoFocus
                  />
                )}
              </form.AppField>
              <Captcha ref={turnstileRef} onToken={token => form.setFieldValue("token", token)} />
              <FormError error={error} />
            </form.Form>
          </form.AppForm>
        </Card.Content>
        <Card.Footer className="mt-4">
          <form.AppForm>
            <form.Subscribe selector={state => state.values.token}>
              {token => (
                <form.SubmitButton fullWidth isDisabled={captchaPending(token)}>
                  {m.pub_forgot_submit()}
                </form.SubmitButton>
              )}
            </form.Subscribe>
          </form.AppForm>
        </Card.Footer>
      </Card>
    </AuthLayout>
  );
}
