import {AlertDialog, Button, Card, Chip, Modal, Separator, Skeleton} from "@heroui/react";
import {ParaglideMessage} from "@inlang/paraglide-js-react";
import type {TurnstileInstance} from "@marsidev/react-turnstile";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {useRouter} from "@tanstack/react-router";
import {LaptopIcon, LockKeyholeIcon, SmartphoneIcon} from "lucide-react";
import {Fragment, useRef, useState} from "react";
import {toast} from "sonner";
import {z} from "zod";

import {IconTooltip} from "@/components/icon-button";
import {authClient} from "@/lib/auth-client";
import {authErrorMessage} from "@/lib/auth-helpers";
import {intlLocale} from "@/lib/direction";
import {m} from "@/paraglide/messages";

import {FormError, GoogleLogo} from "./auth-layout";
import {Captcha, captchaHeaders, captchaPending} from "./captcha";
import {ControlledAlertDialog, ControlledModal} from "./controlled-dialog";
import {useAppForm} from "./form";

const ACCOUNTS_KEY = ["auth", "accounts"];
const SESSIONS_KEY = ["auth", "sessions"];
/** Sessions listed before "Show all": an account signed in for a few hunts can have a hundred. */
const SESSIONS_SHOWN = 5;

/** Which ways this user can sign in: "credential" (a password) and/or "google". */
function useLinkedProviders() {
  return useQuery({
    queryKey: ACCOUNTS_KEY,
    queryFn: async () => {
      const {data, error} = await authClient.listAccounts();
      if (error) throw new Error(error.message);
      // providerId → accountId (unlinking needs the account's id).
      return new Map(data.map(account => [account.providerId, account.accountId]));
    },
  });
}

function MethodRow({
  icon,
  title,
  description,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 py-2">
      <span className="text-muted flex size-8 shrink-0 items-center justify-center [&_svg]:size-4">
        {icon}
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium">{title}</span>
        <span className="text-muted text-xs">{description}</span>
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

async function connectGoogle() {
  const {error} = await authClient.linkSocial({
    provider: "google",
    callbackURL: "/profile",
    // A Google account that can't be connected (another email, or another WOW account's) comes
    // back with `?error=`, which the profile page explains.
    errorCallbackURL: "/profile",
  });
  if (error) toast.error(authErrorMessage(error, m.ca_account_connect_google_error()));
}

/** Password and Google sign-in; passkeys have their own card. */
export function SignInMethodsCard({email}: {email: string}) {
  const providers = useLinkedProviders();
  const queryClient = useQueryClient();
  const hasPassword = providers.data?.has("credential") ?? false;
  const hasGoogle = providers.data?.has("google") ?? false;
  const [isChangeOpen, setIsChangeOpen] = useState(false);
  const [isSetOpen, setIsSetOpen] = useState(false);

  const disconnectGoogle = async () => {
    const accountId = providers.data?.get("google");
    if (!accountId) return;
    const {error} = await authClient.unlinkAccount({accountId});
    if (error) {
      toast.error(authErrorMessage(error, m.ca_account_disconnect_google_error()));
      return;
    }
    toast.success(m.ca_account_google_disconnected());
    await queryClient.invalidateQueries({queryKey: ACCOUNTS_KEY});
  };

  return (
    <Card>
      <Card.Header>
        <Card.Title>{m.ca_account_methods_title()}</Card.Title>
      </Card.Header>
      <Card.Content>
        {providers.isPending ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : (
          <>
            <MethodRow
              icon={<LockKeyholeIcon />}
              title={m.ca_account_password()}
              description={hasPassword ? m.ca_account_password_set() : m.ca_account_not_set()}>
              {hasPassword ? (
                <Button size="sm" variant="secondary" onPress={() => setIsChangeOpen(true)}>
                  {m.ca_account_change()}
                </Button>
              ) : (
                <Button size="sm" variant="secondary" onPress={() => setIsSetOpen(true)}>
                  {m.ca_account_set_password()}
                </Button>
              )}
            </MethodRow>
            <Separator />
            <MethodRow
              icon={<GoogleLogo />}
              title="Google"
              description={
                hasGoogle ? m.ca_account_google_connected() : m.ca_account_google_hint()
              }>
              {hasGoogle ? (
                <Button
                  size="sm"
                  variant="tertiary"
                  // Keep at least one way in: better-auth also refuses to unlink the last method.
                  isDisabled={!hasPassword}
                  onPress={() => void disconnectGoogle()}>
                  {m.ca_common_disconnect()}
                </Button>
              ) : (
                <Button size="sm" variant="secondary" onPress={() => void connectGoogle()}>
                  {m.ca_drive_connect()}
                </Button>
              )}
            </MethodRow>
          </>
        )}
      </Card.Content>
      <ChangePasswordDialog isOpen={isChangeOpen} onOpenChange={setIsChangeOpen} />
      <SetPasswordDialog email={email} isOpen={isSetOpen} onOpenChange={setIsSetOpen} />
    </Card>
  );
}

function ChangePasswordDialog({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: {currentPassword: "", newPassword: ""},
    onSubmit: async ({value}) => {
      setError(null);
      const result = await authClient.changePassword({
        currentPassword: value.currentPassword,
        newPassword: value.newPassword,
        // A changed password should lock out anyone else who had it.
        revokeOtherSessions: true,
      });
      if (result.error) {
        setError(authErrorMessage(result.error, m.ca_account_change_password_error()));
        return;
      }
      toast.success(m.ca_account_password_changed());
      form.reset();
      onOpenChange(false);
      await queryClient.invalidateQueries({queryKey: SESSIONS_KEY});
    },
  });
  return (
    <ControlledModal
      isOpen={isOpen}
      onOpenChange={open => {
        if (!open) {
          form.reset();
          setError(null);
        }
        onOpenChange(open);
      }}>
      <Modal.Container size="sm">
        <Modal.Dialog>
          <IconTooltip label={m.ca_common_close()}>
            <Modal.CloseTrigger />
          </IconTooltip>
          <Modal.Header>
            <Modal.Heading>{m.ca_account_change_password()}</Modal.Heading>
          </Modal.Header>
          <Modal.Body>
            <form.AppForm>
              <form.Form onChange={() => setError(null)}>
                <form.AppField name="currentPassword">
                  {field => (
                    <field.PasswordField
                      variant="secondary"
                      label={m.ca_account_current_password()}
                      autoComplete="current-password"
                      autoFocus
                    />
                  )}
                </form.AppField>
                <form.AppField
                  name="newPassword"
                  validators={{onSubmit: z.string().min(8, m.ca_account_password_min())}}>
                  {field => (
                    <field.PasswordField
                      variant="secondary"
                      label={m.ca_account_new_password()}
                      description={m.ca_account_new_password_description()}
                      autoComplete="new-password"
                    />
                  )}
                </form.AppField>
                <FormError error={error} />
              </form.Form>
            </form.AppForm>
          </Modal.Body>
          <Modal.Footer>
            <Button slot="close" variant="tertiary">
              {m.ca_common_cancel()}
            </Button>
            <form.AppForm>
              <form.SubmitButton>{m.ca_account_change_password()}</form.SubmitButton>
            </form.AppForm>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </ControlledModal>
  );
}

/**
 * Accounts made with Google have no password; send a link to set one, like a reset. Like a reset,
 * setting it signs the account out everywhere (revokeSessionsOnPasswordReset), here too.
 */
function SetPasswordDialog({
  email,
  isOpen,
  onOpenChange,
}: {
  email: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [isSending, setIsSending] = useState(false);
  const turnstileRef = useRef<TurnstileInstance>(null);
  const send = async () => {
    if (captchaPending(token)) return;
    setError(null);
    setIsSending(true);
    const result = await authClient.requestPasswordReset({
      email,
      redirectTo: "/reset-password",
      fetchOptions: {headers: captchaHeaders(token)},
    });
    setIsSending(false);
    if (result.error) {
      // The token was spent: wait for the next.
      turnstileRef.current?.reset();
      setToken("");
      setError(authErrorMessage(result.error, m.ca_account_send_email_error()));
      return;
    }
    toast.success(m.ca_account_check_email({email}));
    onOpenChange(false);
  };
  return (
    <ControlledModal isOpen={isOpen} onOpenChange={onOpenChange}>
      <Modal.Container size="sm">
        <Modal.Dialog>
          <IconTooltip label={m.ca_common_close()}>
            <Modal.CloseTrigger />
          </IconTooltip>
          <Modal.Header>
            <Modal.Heading>{m.ca_account_set_password()}</Modal.Heading>
          </Modal.Header>
          <Modal.Body className="flex flex-col gap-4">
            <p className="text-muted text-sm">
              <ParaglideMessage
                message={m.ca_account_set_password_body}
                inputs={{email}}
                markup={{
                  email: ({children}) => <span className="text-foreground">{children}</span>,
                }}
              />
            </p>
            <p className="text-muted text-sm">{m.pub_profile_set_password_signout()}</p>
            <Captcha ref={turnstileRef} onToken={setToken} />
            <FormError error={error} />
          </Modal.Body>
          <Modal.Footer>
            <Button slot="close" variant="tertiary">
              {m.ca_common_cancel()}
            </Button>
            <Button
              isPending={isSending}
              isDisabled={captchaPending(token)}
              onPress={() => void send()}>
              {m.ca_account_send_link()}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </ControlledModal>
  );
}

/** A readable "Chrome on macOS" from a user agent string. */
function describeDevice(userAgent: string | null | undefined) {
  const ua = userAgent ?? "";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : null;
  const os = /iPhone|iPad/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : null;
  const isMobile = /iPhone|Android.+Mobile/.test(ua);
  const name =
    browser && os
      ? m.ca_account_device_on({browser, os})
      : (browser ?? os ?? m.ca_account_unknown_device());
  return {name, isMobile};
}

type Session = NonNullable<ReturnType<typeof authClient.useSession>["data"]>["session"];

/** Where this account is signed in, with a way to sign out the others. */
export function SessionsCard({current}: {current: Session}) {
  const currentToken = current.token;
  const queryClient = useQueryClient();
  const sessions = useQuery({
    queryKey: SESSIONS_KEY,
    queryFn: async () => {
      const {data, error} = await authClient.listSessions();
      if (error) throw new Error(error.message);
      // The most recently active first.
      return data.toSorted(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );
    },
  });
  const refresh = () => queryClient.invalidateQueries({queryKey: SESSIONS_KEY});

  const revoke = async (token: string) => {
    const {error} = await authClient.revokeSession({token});
    if (error) toast.error(authErrorMessage(error, m.ca_account_signout_device_error()));
    await refresh();
  };
  const revokeOthers = async () => {
    const {error} = await authClient.revokeOtherSessions();
    if (error) toast.error(authErrorMessage(error, m.ca_account_signout_others_error()));
    else toast.success(m.ca_account_signed_out_others());
    await refresh();
  };
  // This device first, as the live session has it now, not as it was when the list was fetched:
  // changing the password replaces this session with a new one. (The server lists at most 100,
  // which can leave this one out.)
  const others = (sessions.data ?? []).filter(session => session.token !== currentToken);
  const [showAll, setShowAll] = useState(false);
  const all = sessions.data ? [current, ...others] : [];
  const shown = showAll ? all : all.slice(0, SESSIONS_SHOWN);

  return (
    <Card>
      <Card.Header>
        <Card.Title>{m.ca_account_sessions_title()}</Card.Title>
        <Card.Description>{m.ca_account_sessions_description()}</Card.Description>
      </Card.Header>
      <Card.Content>
        {sessions.isPending ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : (
          shown.map((session, i) => {
            const device = describeDevice(session.userAgent);
            const isCurrent = session.token === currentToken;
            return (
              <Fragment key={session.id}>
                {i > 0 && <Separator />}
                <MethodRow
                  icon={device.isMobile ? <SmartphoneIcon /> : <LaptopIcon />}
                  title={device.name}
                  description={
                    <>
                      {isCurrent
                        ? m.ca_account_active_now()
                        : m.ca_account_last_active({
                            time: new Date(session.updatedAt).toLocaleString(intlLocale()),
                          })}
                      {session.ipAddress ? ` · ${session.ipAddress}` : ""}
                    </>
                  }>
                  {isCurrent ? (
                    <Chip size="sm" variant="soft" color="success">
                      {m.ca_account_this_device()}
                    </Chip>
                  ) : (
                    <Button size="sm" variant="tertiary" onPress={() => void revoke(session.token)}>
                      {m.ca_account_sign_out()}
                    </Button>
                  )}
                </MethodRow>
              </Fragment>
            );
          })
        )}
        {all.length > SESSIONS_SHOWN && (
          <>
            <Separator />
            <Button
              variant="ghost"
              size="sm"
              className="-ms-3 mt-2 self-start"
              onPress={() => setShowAll(!showAll)}>
              {showAll ? m.ca_account_show_fewer() : m.ca_account_show_all({count: all.length})}
            </Button>
          </>
        )}
      </Card.Content>
      {others.length > 0 && (
        <Card.Footer>
          <Button variant="secondary" onPress={() => void revokeOthers()}>
            {m.ca_account_sign_out_others()}
          </Button>
        </Card.Footer>
      )}
    </Card>
  );
}

/** Permanently deleting the account; the person's past activity stays, as "Deleted user". */
export function DangerZoneCard() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const providers = useLinkedProviders();
  const hasPassword = providers.data?.has("credential") ?? false;
  const [isOpen, setIsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: {password: "", confirm: ""},
    onSubmit: async ({value}) => {
      setError(null);
      if (value.confirm.trim().toLowerCase() !== "delete") {
        setError(m.ca_account_type_delete_error());
        return;
      }
      const result = await authClient.deleteUser(hasPassword ? {password: value.password} : {});
      if (result.error) {
        const message = result.error.message ?? "";
        setError(
          /fresh|expired|re-?auth/i.test(message)
            ? m.ca_account_reauth()
            : authErrorMessage(result.error, m.ca_account_delete_error())
        );
        return;
      }
      toast.success(m.ca_account_deleted());
      await router.navigate({to: "/"});
      // As on signing out: nothing of the deleted account's may show to whoever uses this tab next.
      queryClient.clear();
    },
  });
  return (
    <Card className="border-danger/40 border">
      <Card.Header>
        <Card.Title>{m.ca_account_delete_title()}</Card.Title>
        <Card.Description>{m.ca_account_delete_description()}</Card.Description>
      </Card.Header>
      <Card.Footer>
        <Button variant="danger-soft" onPress={() => setIsOpen(true)}>
          {m.ca_account_delete_button()}
        </Button>
      </Card.Footer>
      <ControlledAlertDialog
        isOpen={isOpen}
        onOpenChange={open => {
          if (!open) {
            form.reset();
            setError(null);
          }
          setIsOpen(open);
        }}>
        <AlertDialog.Container size="sm">
          <AlertDialog.Dialog>
            <IconTooltip label={m.ca_common_close()}>
              <AlertDialog.CloseTrigger />
            </IconTooltip>
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>{m.ca_account_delete_heading()}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <form.AppForm>
                <form.Form onChange={() => setError(null)}>
                  <p className="text-muted text-sm">{m.ca_account_delete_body()}</p>
                  {hasPassword && (
                    <form.AppField name="password">
                      {field => (
                        <field.PasswordField
                          variant="secondary"
                          label={m.ca_account_password()}
                          autoComplete="current-password"
                        />
                      )}
                    </form.AppField>
                  )}
                  <form.AppField name="confirm">
                    {field => (
                      <field.TextField
                        variant="secondary"
                        label={m.ca_account_type_delete_label()}
                        autoComplete="off"
                      />
                    )}
                  </form.AppField>
                  <FormError error={error} />
                </form.Form>
              </form.AppForm>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button slot="close" variant="tertiary">
                {m.ca_common_cancel()}
              </Button>
              <form.AppForm>
                <form.SubmitButton variant="danger">
                  {m.ca_account_delete_title()}
                </form.SubmitButton>
              </form.AppForm>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </ControlledAlertDialog>
    </Card>
  );
}
