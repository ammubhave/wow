import {oauthProviderClient} from "@better-auth/oauth-provider/client";
import {passkeyClient} from "@better-auth/passkey/client";
import {
  adminClient,
  inferOrgAdditionalFields,
  lastLoginMethodClient,
} from "better-auth/client/plugins";
import {organizationClient} from "better-auth/client/plugins";
import {inferAdditionalFields} from "better-auth/client/plugins";
import {createAuthClient} from "better-auth/react";

import type {auth} from "./auth";

export const authClient = createAuthClient({
  plugins: [
    inferAdditionalFields<typeof auth>(),
    organizationClient({schema: inferOrgAdditionalFields<typeof auth>()}),
    passkeyClient(),
    lastLoginMethodClient(),
    // "Log in as" for whoever runs WOW (see admin() in auth.ts).
    adminClient(),
    // The OAuth consent page (/oauth/consent).
    oauthProviderClient(),
  ],
});
