import {Avatar, Card, Label, Link} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import {createFileRoute, useNavigate} from "@tanstack/react-router";
import {useEffect, useState} from "react";
import {toast} from "sonner";
import {cn} from "tailwind-variants";
import {z} from "zod";

import {DangerZoneCard, SessionsCard, SignInMethodsCard} from "@/components/account-settings";
import {useAppForm} from "@/components/form";
import {LanguageCard} from "@/components/language-card";
import {Page, READING_WIDTH} from "@/components/page";
import {ProfileSkeleton} from "@/components/page-skeletons";
import {PasskeysCard} from "@/components/passkeys-card";
import {userAvatarSrc, userInitials} from "@/components/user-hover-card";
import {authClient} from "@/lib/auth-client";
import {authErrorMessage, profileErrorMessage} from "@/lib/auth-helpers";
import {normalizeUserName, userNameField} from "@/lib/user-name";
import {m} from "@/paraglide/messages";

export const Route = createFileRoute("/_workspace/_app/profile")({
  component: RouteComponent,
  pendingComponent: ProfileSkeleton,
  head: () => ({meta: [{title: m.pub_profile_head_title()}]}),
  // better-auth comes back here with `?error=` when connecting Google or confirming a new email
  // failed.
  validateSearch: z.object({error: z.string().optional()}),
});

function RouteComponent() {
  const {data} = authClient.useSession();
  const {error} = Route.useSearch();
  const navigate = useNavigate();
  useEffect(() => {
    if (!error) return;
    // An id, so showing it twice (React's dev double effects) shows one.
    toast.error(profileErrorMessage(error), {id: "profile-error"});
    // Shown once: a reload or a shared link shouldn't show it again.
    void navigate({to: "/profile", search: {}, replace: true});
  }, [error, navigate]);
  // Right after a fresh load the session may still be on its way.
  if (!data) return <ProfileSkeleton />;
  return (
    <Page title={m.pub_profile_title()}>
      <div className={cn(READING_WIDTH, "flex flex-col gap-4")}>
        <ProfileCard user={data.user} />
        <LanguageCard />
        <SignInMethodsCard email={data.user.email} />
        <PasskeysCard />
        <SessionsCard current={data.session} />
        <DangerZoneCard />
      </div>
    </Page>
  );
}

function ProfileCard({
  user,
}: {
  user: NonNullable<ReturnType<typeof authClient.useSession>["data"]>["user"];
}) {
  // The new address an email change is waiting on: the account keeps the current one until it's
  // confirmed, and so does the field (saving the name again mustn't ask again).
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: {name: user.name, email: user.email},
    onSubmit: async ({value}) => {
      const result = {saved: true};
      const name = normalizeUserName(value.name);
      const email = value.email.trim();
      let emailChangeSent = false;
      if (user.name !== name) {
        await authClient.updateUser(
          {name},
          {
            onSuccess: async () => {
              toast.success(m.pub_profile_saved());
            },
            onError: error => {
              result.saved = false;
              toast.error(authErrorMessage(error.error, m.pub_profile_save_failed()));
            },
          }
        );
      }
      if (user.email.toLowerCase() !== email.toLowerCase()) {
        await authClient.changeEmail(
          {newEmail: email, callbackURL: "/profile"},
          {
            onSuccess: () => {
              emailChangeSent = true;
              setPendingEmail(email);
              toast.success(m.pub_profile_email_confirm());
            },
            onError: error => {
              result.saved = false;
              toast.error(authErrorMessage(error.error, m.pub_profile_save_failed()));
            },
          }
        );
      }
      // Saved: the form is clean again (its Save button says so). The email stays the current one
      // until the new one is confirmed.
      if (result.saved) form.reset({name, email: emailChangeSent ? user.email : email});
    },
  });
  return (
    <Card>
      <Card.Header>
        <Card.Title>{m.pub_profile_card_title()}</Card.Title>
        <Card.Description>{m.pub_profile_card_description()}</Card.Description>
      </Card.Header>
      <Card.Content>
        <form.AppForm>
          <form.Form>
            <form.AppField name="email">
              {field => (
                <field.TextField
                  variant="secondary"
                  label={m.pub_auth_email_label()}
                  autoComplete="email"
                  description={
                    pendingEmail && pendingEmail !== user.email
                      ? m.pub_profile_email_pending({email: pendingEmail})
                      : undefined
                  }
                />
              )}
            </form.AppField>
            <form.AppField name="name" validators={{onSubmit: userNameField}}>
              {field => (
                <field.TextField
                  variant="secondary"
                  label={m.pub_signup_name_label()}
                  autoComplete="name"
                />
              )}
            </form.AppField>
            <div className="flex w-full flex-col gap-1">
              <Label>{m.pub_profile_picture()}</Label>
              <div className="flex items-center gap-4">
                <Avatar>
                  <Avatar.Image src={userAvatarSrc(user)} alt={m.pub_profile_picture()} />
                  <Avatar.Fallback>{userInitials(user.name)}</Avatar.Fallback>
                </Avatar>
                <p className="text-muted text-sm">
                  <ParaglideMessage
                    message={m.pub_profile_picture_help}
                    markup={{
                      link: ({children}) => (
                        <Link
                          href="https://gravatar.com/profile"
                          target="_blank"
                          rel="noopener noreferrer">
                          {children}
                        </Link>
                      ),
                    }}
                  />
                </p>
              </div>
            </div>
          </form.Form>
        </form.AppForm>
      </Card.Content>
      <Card.Footer className="mt-4">
        <form.AppForm>
          <form.SubmitButton savesChanges>{m.pub_common_save()}</form.SubmitButton>
        </form.AppForm>
      </Card.Footer>
    </Card>
  );
}
