# Wafflehaüs Organized Workspaces (WOW)

Welcome to WOW! This is a puzzle-hunt collaboration platform to provide teams with a central workspace where they can manage and collaborate on puzzles, track progress, and communicate effectively.

The platform is available at [www.wafflehaus.io](https://www.wafflehaus.io) for use. If you would like to contribute to the codebase, please follow the instructions below to set up the development environment.

## Getting Started

You need to install Node.js prior to running this project. The recommended method is to use [nvm](https://github.com/nvm-sh/nvm):

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
```

Next, clone the repository and navigate into the project directory.

```bash
git clone git@github.com:ammubhave/wow.git
cd wow
```

You don't need any secrets to run WOW locally: sign up with any email and password, and everything that's part of the site itself works (the board, puzzles, chat, the built-in sheet, whiteboards). Google sign-in, Google Drive and Sheets, the Discord bot, voice calls and push notifications need credentials. For those, make your own development credentials (for example your own Google OAuth client or Discord test bot) and put them in `.env.local`, which git ignores.

The maintainer's `.env.keys` decrypts the project's shared secrets (`.env.local.encrypted`) into `.env.local` on each `pnpm dev`. Without it, `pnpm dev` leaves your `.env.local` alone. Don't share `.env.keys`: it unlocks production credentials.

Next, run the following commands to install dependencies, set up the database, and start the development server:

```bash
nvm use
corepack enable pnpm
pnpm install
pnpm db:migrate
pnpm run dev
```

## Tech Stack

WOW is a single-page React app served by one Cloudflare Worker. The Worker serves the app shell as a static file and runs only `/api/*`.

### Frontend

- [React](https://react.dev/) with [TanStack Router](https://tanstack.com/router) (file-based routes in `src/routes/`), built by [TanStack Start](https://tanstack.com/start) in SPA mode.
- [TanStack Query](https://tanstack.com/query) for server data and [TanStack Form](https://tanstack.com/form) for forms. [Redux Toolkit](https://redux-toolkit.js.org/) holds a little client state, such as presence.
- [HeroUI](https://heroui.com/) and HeroUI Pro for components (on [React Aria](https://react-spectrum.adobe.com/react-aria/)), styled with [Tailwind CSS](https://tailwindcss.com/) v4. [Lucide](https://lucide.dev/) icons, plus a few [React Bits](https://reactbits.dev/) effects.
- [Univer](https://univer.ai/) for the built-in collaborative spreadsheet, [Excalidraw](https://excalidraw.com/) for whiteboards, [Tiptap](https://tiptap.dev/) for rich text, and [Recharts](https://recharts.org/) (through HeroUI Pro) for charts.

### Backend

- [Cloudflare Workers](https://developers.cloudflare.com/workers/) host everything. The API uses [oRPC](https://orpc.unnoq.com/) procedures (`src/server/router/`) validated with [Zod](https://zod.dev/), plus a few [Hono](https://hono.dev/) routes.
- [Cloudflare D1](https://developers.cloudflare.com/d1/) (SQLite) for data, through [Drizzle ORM](https://orm.drizzle.team/).
- [Durable Objects](https://developers.cloudflare.com/durable-objects/) for anything live over WebSockets: the workspace board, chat, presence, notifications, whiteboards and spreadsheets (`src/server/do/`).
- [R2](https://developers.cloudflare.com/r2/) for uploaded files, [Workflows](https://developers.cloudflare.com/workflows/) for delayed jobs, and [Email Routing and Sending](https://developers.cloudflare.com/email-routing/) for email.
- [Cloudflare Realtime](https://developers.cloudflare.com/realtime/) through [PartyTracks](https://github.com/threepointone/partytracks) for voice chat.
- [Better Auth](https://www.better-auth.com/) for accounts (email, Google sign-in and passkeys), with [Turnstile](https://developers.cloudflare.com/turnstile/) against bots.

### Integrations

- The Google Drive and Sheets APIs, for teams that keep puzzle sheets in Google Drive (optional).
- A Discord bot, for puzzle channels and voice.
- [PostHog](https://posthog.com/) for product analytics and error tracking.

### Tooling

- [Vite+](https://viteplus.dev/) (`vp`) runs the dev server, build, tests ([Vitest](https://vitest.dev/)), linting ([Oxlint](https://oxc.rs/), with type checks) and formatting.
- Tests: `pnpm test:unit` for pure modules (in Node), and `pnpm test:workers` for the Durable Objects and D1, inside the Workers runtime ([Workers Vitest integration](https://developers.cloudflare.com/workers/testing/vitest-integration/), `test/workers`). `pnpm build` runs both.
- [pnpm](https://pnpm.io/) for packages, [Wrangler](https://developers.cloudflare.com/workers/wrangler/) for Cloudflare, and [dotenvx](https://dotenvx.com/) for encrypted secrets.
- Pushes to `main` deploy to production through [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/).

Before sending a change, run:

```bash
pnpm lint
pnpm build
```

## Chrome Extension

`extension/` is the WOW Chrome extension ([WXT](https://wxt.dev/) + React). It reuses the website's code (`@/` is `src/`): the oRPC client, the puzzle panel, chat, voice and presence. It signs in through WOW's OAuth provider (better-auth's OAuth 2.1 provider, `/api/auth/oauth2/*`) as a first-party public client, and calls the same API and websocket rooms with its access token instead of the session cookie (see `src/lib/extension.ts`, `src/lib/api-endpoint.ts` and `src/server/request-session.ts`).

- `pnpm ext:dev` builds it against a local WOW (`WOW_ORIGIN`, default `http://localhost:3140`) and opens Chrome with it loaded.
- `pnpm ext:build` builds it for production (`extension/.output/chrome-mv3`). `pnpm ext:zip` packs it for the Chrome Web Store.
- `pnpm ext:check` type-checks it.

The extension's ID (`nimgpjcklefjcmbfjhminmkhhjdkicck`) is the one the Chrome Web Store gave it. Development builds get the same ID from the store's public key in `extension/.pubkey`; `pnpm ext:zip` leaves the key out, since the store refuses a package with one. The ID is in `src/lib/extension.ts`, which the server's trusted origins use, and in the OAuth client's redirect URI (a migration).

## Database Migrations

Schema changes go through Drizzle migrations in `migrations/`:

1. Edit `src/lib/db/schema.ts`.
2. `pnpm db:generate` writes a new migration. Review the SQL before committing it.
3. `pnpm db:migrate` applies pending migrations to your local database.
4. After merging, `pnpm db:migrate:prod` applies them to production (`node scripts/migrate-d1-prod.mjs --dry-run` lists what is pending). Apply migrations before deploying code that depends on them.

`drizzle-kit push` is disabled for production. On D1, a migration that rebuilds a table (`DROP TABLE`) cascade-deletes every row that references it, because D1 ignores `PRAGMA foreign_keys=OFF`. `pnpm db:generate` and both migrate commands refuse such migrations until the dependent rows are preserved (see `scripts/2026-10-01-d1-reconcile-schema.sql`) and the migration is marked `-- d1-cascade-reviewed`.

## Secrets Management

All secrets are checked in encrypted format using [DotenvX](https://dotenvx.com). To make changes to your secrets, follow the instructions below.

1. Make changes in .env.local file.

2. Encrypt the .env.local file using the command below.

```bash
pnpm encrypt
```

3. Commit the changes to the .env.local.encrypted file to source control.

4. Update the secret in the Cloudflare dashboard.

## License and Contributions

Please refer to the `LICENSE` file for the applicable terms.

Contributions are welcome. By submitting a contribution (e.g. a pull request), you agree that it may be used and incorporated into the project and that the ownership of such contributions shall be assigned to the project maintainer in accordance with the terms of the `LICENSE` file.
