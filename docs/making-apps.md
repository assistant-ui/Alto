# Making apps

## A new app

Every app starts as a copy of the baseline app (`apps/baseline`, a file of notes), which has the features apps share
and nothing else:

- **Auto updates:** its manifest names its own feed, and `pnpm app publish <app>` releases the next build to it (below);
  appOS updates the app from there.
- **Statewire for sync:** one Statewire host per file (`appos-statewire`'s `statewireFile`) gives the page live state
  and commands; the data lives in the LiveWorker's own SQLite.
- **An MCP server:** the same host, at the file's address + `/mcp` (`appos.mcp`).
- **The CLI:** `appos attach <file link>`, then `appos <app> <tool>`, signed in per app on a personal host.
- **The look:** `appos-ui`.

`pnpm app:new <name> [<Title>]` copies it to `apps/<name>` under the new name, makes the app's signing key and its
`did:web` document; `pnpm app dev <name>` runs it and `pnpm app publish <name>` releases it (the baseline itself is
never published). Only what the baseline uses is shared:
`appos-client`, `appos-statewire`, `appos-ui`, `appos-cli`, `apps/static-app.vite.ts` and `scripts/app-publish.mjs`.
An app picks up a change to them on its next publish.

## Releasing

`pnpm app publish <name>` is the release, from a Mac with the app's key in `~/.config/appos/keys`: it builds the app,
signs it there and uploads it to the App Store (`scripts/app-store.mjs`); it is live once the command ends, with no
commit. The build number is one above the newest the cloud holds. The dashboard serves the uploads at the app's old
addresses (`/apps/<app>/updates.json`, `<app>.swbn`, each build's own file name and the app's CLI;
`dashboard/store-uploads.ts`), so installed copies update as before. Nothing releases on a push.

## Build apps with agents

- **Dev viewer** (`/dev`): dev apps keep their source files in the
  dashboard's IndexedDB (`appos-dev`). Every change rebuilds a bundle and
  reloads the running app; its console output and errors show in the log
  panel. "Add to home screen" promotes it to a normal app.
- **WebMCP**: the page registers `list_apps`, `create_dev_app`,
  `write_file`, `read_file`, `list_files`, `delete_file`, `open_app`,
  `get_app_logs`, `promote_dev_app` and `install_app_from_url` with
  `document.modelContext` (or `navigator.modelContext`). The ChatGPT desktop
  app's built-in browser calls them once "Enable site tools" is on.
- **MCP**: the dev server serves the same tools at `/__appos/mcp`
  (streamable HTTP, `Authorization: Bearer <token>`). Calls run in the
  newest open dashboard tab.
- **Documents**: Markdown documents agents read and write, for specs
  written together. Each is a live file of the Markdown app shared by link
  (`/f/<id>#k=<key>`), so an open copy shows every write at once.
  The dev server runs `list_documents`, `read_document`, `write_document`
  (`baseRev`: a stale write gets 409 with the current text),
  `create_document` and `add_document` (by link) itself, as MCP tools and
  as JSON at `/__appos/api/documents[/<id>]` (same token). No tab needs to
  be open. It keeps the documents it knows in `~/.appos/documents.json`
  (`APPOS_DOCUMENTS_FILE`; cloud: `APPOS_CLOUD_URL`).
  `APPOS_DOCUMENTS_NO_AUTH=1` drops the token for these routes only; off
  by default. `scripts/documents.ts`.
- **Push**: `pnpm appos push <dir|file.wbn>` builds a folder if needed,
  signs it with a per-folder key in `~/.config/appos/keys/` (its `did:key`)
  and installs it in the open dashboard, or updates that app. Other
  machines can fetch the CLI from `/__appos/cli.mjs`.
- **Dev**: `pnpm appos dev <dir> [--name <slot>] [--no-open]` pushes to a
  dev slot (`<dir>-dev`, its own dev key), opens it in the dashboard, then
  watches the folder (not `dist/`, `node_modules/`, dot-folders) and
  rebuilds and pushes on every change. The push carries `?dev=1`, so the
  relay sends `changed` to every dashboard tab and open views of the app
  reload. A failed build is printed and the last good version stays. No HMR.
- **Sign**: `pnpm appos keygen <keyfile> [--did did:web:…]` makes a key and
  prints its `did:key` and a `did.json`; `pnpm appos sign <dir|file.wbn>
  --key <keyfile> [--did <did>]` writes a `.swbn` (the DID defaults to the
  manifest's `appos.did`, else the key's `did:key`); `pnpm appos origin
  <did>` prints the app's origin in a site that embeds it (appOS runs each
  app on an origin of its own per install; App info shows it).
- **Publish**: `pnpm appos publish <dir> --key <keyfile> [--did <did>] --out
  <dir> [--channel beta]` signs `<name>-<version>-<build>.swbn` into `--out`
  and adds it to the channel's feed there (`updates.json` for stable,
  `updates-<channel>.json` otherwise; made if missing). The build
  (`appos.build`) must be above the feed's highest.
- **Promote**: `pnpm appos promote <dir> --from beta --to stable [--build n]`
  lists the same signed build in another feed, without re-signing.

The relay token is created in `.appos-token` (gitignored) and printed when
`pnpm dev` starts. The Docs app's "Build with agents" page has setup for
Codex and Claude Code.
