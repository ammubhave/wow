import {Button, Card, Skeleton} from "@heroui/react";
import {KeyRoundIcon, PlusIcon, TrashIcon} from "lucide-react";
import {useState} from "react";
import {toast} from "sonner";

import {IconButton} from "@/components/icon-button";
import {authClient} from "@/lib/auth-client";
import {intlLocale} from "@/lib/direction";
import {m} from "@/paraglide/messages";

async function removePasskey(id: string) {
  const {error} = await authClient.passkey.deletePasskey({id});
  if (error) toast.error(error.message || m.cn_passkeys_remove_error());
  else toast.success(m.cn_passkeys_removed());
}

/** The signed-in user's passkeys: add one for this device, or remove old ones. */
export function PasskeysCard() {
  const {data: passkeys, isPending} = authClient.useListPasskeys();
  const [isAdding, setIsAdding] = useState(false);

  const addPasskey = async () => {
    setIsAdding(true);
    const result = await authClient.passkey.addPasskey();
    setIsAdding(false);
    if (result?.error) {
      // Dismissing the browser prompt isn't an error worth shouting about.
      if (!("code" in result.error) || result.error.code !== "REGISTRATION_CANCELLED") {
        toast.error(result.error.message || m.cn_passkeys_add_error());
      }
      return;
    }
    toast.success(m.cn_passkeys_added());
  };

  return (
    <Card>
      <Card.Header>
        <Card.Title>{m.cn_passkeys_title()}</Card.Title>
        <Card.Description>{m.cn_passkeys_description()}</Card.Description>
      </Card.Header>
      <Card.Content className="gap-2">
        {isPending ? (
          <Skeleton className="h-10 w-full" />
        ) : passkeys && passkeys.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {passkeys.map(passkey => (
              <li key={passkey.id} className="flex items-center gap-3 py-1">
                <KeyRoundIcon aria-hidden="true" className="text-muted size-4 shrink-0" />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm">
                    {passkey.name || m.cn_passkeys_default_name()}
                  </span>
                  <span className="text-muted text-xs">
                    {m.cn_passkeys_added_on({
                      date: new Date(passkey.createdAt).toLocaleDateString(intlLocale()),
                    })}
                  </span>
                </div>
                <IconButton
                  size="sm"
                  variant="ghost"
                  label={m.cn_passkeys_remove_aria({
                    name: passkey.name || m.cn_passkeys_default_name_lower(),
                  })}
                  onPress={() => void removePasskey(passkey.id)}>
                  <TrashIcon />
                </IconButton>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted text-sm">{m.cn_passkeys_empty()}</p>
        )}
      </Card.Content>
      <Card.Footer>
        <Button variant="secondary" isPending={isAdding} onPress={() => void addPasskey()}>
          <PlusIcon />
          {m.cn_passkeys_add()}
        </Button>
      </Card.Footer>
    </Card>
  );
}
