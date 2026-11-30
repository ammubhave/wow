import {Card, linkVariants} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import {createFileRoute, Link, useRouter} from "@tanstack/react-router";
import {useState} from "react";
import {toast} from "sonner";
import {z} from "zod";

import {AuthLayout, FormError} from "@/components/auth-layout";
import {useAppForm} from "@/components/form";
import {AuthSkeleton} from "@/components/page-skeletons";
import {authClient} from "@/lib/auth-client";
import {authErrorMessage} from "@/lib/auth-helpers";
import {m} from "@/paraglide/messages";

export const Route = createFileRoute("/_public/reset-password")({
  component: RouteComponent,
  pendingComponent: () => <AuthSkeleton fields={1} buttons={0} />,
  head: () => ({meta: [{title: m.pub_reset_head_title()}]}),
  // better-auth sends a used or expired link here with `?error=INVALID_TOKEN` and no token.
  validateSearch: z.object({token: z.string().optional(), error: z.string().optional()}),
});

function RouteComponent() {
  const {token, error} = Route.useSearch();
  if (!token || error) return <LinkExpired />;
  return <ResetForm token={token} />;
}

function LinkExpired() {
  return (
    <AuthLayout>
      <Card>
        <Card.Header>
          <Card.Title className="text-lg font-semibold">{m.pub_reset_title()}</Card.Title>
        </Card.Header>
        <Card.Content>
          <p className="text-muted text-sm">
            <ParaglideMessage
              message={m.pub_reset_link_expired}
              markup={{
                link: ({children}) => (
                  <Link className={linkVariants().base()} to="/forgot-password">
                    {children}
                  </Link>
                ),
              }}
            />
          </p>
        </Card.Content>
      </Card>
    </AuthLayout>
  );
}

function ResetForm({token}: {token: string}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: {password: ""},
    onSubmit: async ({value}) => {
      setError(null);
      await authClient.resetPassword(
        {newPassword: value.password, token},
        {
          onSuccess: async () => {
            toast.success(m.pub_reset_success());
            // Every session of the account just ended (revokeSessionsOnPasswordReset), maybe this
            // browser's: ask past the session cookie's cache, so the login page doesn't take this
            // browser for still signed in.
            await authClient.getSession({query: {disableCookieCache: true}});
            authClient.$store.notify("$sessionSignal");
            await router.navigate({to: "/login"});
          },
          onError: context => {
            setError(authErrorMessage(context.error, m.pub_reset_failed()));
          },
        }
      );
    },
  });
  return (
    <AuthLayout>
      <Card>
        <Card.Header>
          <Card.Title className="text-lg font-semibold">{m.pub_reset_title()}</Card.Title>
        </Card.Header>
        <Card.Content>
          <form.AppForm>
            <form.Form onChange={() => setError(null)}>
              <form.AppField
                name="password"
                validators={{onSubmit: z.string().min(8, m.pub_auth_password_too_short())}}>
                {field => (
                  <field.PasswordField
                    variant="secondary"
                    label={m.pub_reset_new_password_label()}
                    description={m.pub_auth_password_description()}
                    autoComplete="new-password"
                    autoFocus
                  />
                )}
              </form.AppField>
              <FormError error={error} />
            </form.Form>
          </form.AppForm>
        </Card.Content>
        <Card.Footer className="mt-4">
          <form.AppForm>
            <form.SubmitButton fullWidth>{m.pub_reset_submit()}</form.SubmitButton>
          </form.AppForm>
        </Card.Footer>
      </Card>
    </AuthLayout>
  );
}
