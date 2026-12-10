# appOS

A web home screen that runs signed app bundles (`.swbn`). Every app is a
DID (`did:key`, `did:web` or `did:plc`) and runs on its own sandbox origin,
`https://<base32(sha256(did))>.apps.auiusercontent.com`, which `sandbox/`
provides: a boot page at `/__appos/boot.html` that verifies the signature
and identity before storing a bundle, and a service worker at
`/__appos/sw.js` that serves only verified bundles from IndexedDB. The rules
are in `src/lib/swbn/identity.ts` and the Docs app's "Signing and identity"
page (`apps/docs/content/01-spec/02-signing.md`).

There is no install step. Home shows apps (app-centric, Nov 20): opening a
file-based app (`appos.extension`) shows its start page (`src/start`): New
file, Open…, its recent files and all of them, its home file first. Any other
app goes straight into its home file (`appos.home`), its last-used file, or
a new one. Recent files on Home lists every LiveWorker on every host the shell is
signed in to and the files on this device (`src/lib/files.ts`,
`docs/backend.md` "Files"); App info lists an app's files and where each is
stored. The Files app (`apps/files`, in the App Store) lists every app's
files by host, through `appos.files.all()`, which only its DID gets
(`src/lib/files-app.ts`).

An app can show another app's page inside its own (`appos.embed(slot, did, path)`, a page that app lists in
`appos.embeddable`) and tell it what is selected (`appos.setSelection`, heard there with `appos.onSelection`): the
Board's composer in Blueprints, quoting the lines selected. The shell runs the page as a frame of its own app over the
slot (`src/lib/embeds.ts`); the Docs app's "App files" page has the rules.

Lightbox (`apps/lightbox`, in the App Store) lays out every screen of an
app as live frames on one canvas, by surface, on a desktop and a phone, light
and dark, and pins feedback anywhere (C, then click). Its files are scene
sources: a URL that serves `lightbox.json` (`{ name, scenes: [{ id, surface,
title, page, phoneQuery?, devices?, schemes? }], feedback?, pins? }`, URLs
relative to it) and the pages. A page answers `{ type: "lightbox:inspect",
id, x, y }` from its parent with `{ type: "lightbox:inspected", id, element,
crop }` (a PNG data URL), since the app can't read another origin's DOM. A
pin is `POST feedback { pin, crop }`; `GET pins` lists them with a state and
label. A host can serve the app a LiveWorker whose `/source` answers a signed
source URL (nomOS does: its release's design scenes, pins as threads to nom).
Typed URLs and file links (`/a/<did>/<name>#d=<base64url URL>`) work too.

The hosted appOS is for members only for now (`APPOS_MEMBERS_ONLY` in
`wrangler.dashboard.jsonc`, `dashboard/members-only.ts`): its page, its code
and the signed-in cloud routes answer only the App Store's members below.
Anyone else gets a page that offers sign-in, and a CLI signed in as anyone
else gets 403 `not-a-member` from the cloud. What programs fetch is
unchanged: sign-in, the CLI's and hosts' routes, webhooks, signed uploads,
bundles, agents' OAuth, files' addresses, public app folders, the CLI's
package, and the manifest and icons. Remove the variable to open appOS up.

The page lives at `https://app-os.assistant-ui.workers.dev` (the `app-os`
Worker, the same build). The old address,
`https://appos.assistant-ui.workers.dev`, has no page (`APPOS_PROGRAMS_ONLY`):
it answers only what programs fetch, and stays the address in app IDs,
update feeds and the URLs the cloud makes until those move.

The App Store (`src/store`) is built in, in Apps for people signed in with
a verified email, @assistant-ui.com or one the dashboard worker's
`STORE_EXTRA_MEMBERS` lists (comma separated), or as accounts staff
(`dashboard/store.ts`).
Only app-os (the page) has the list; set it with
`wrangler secret put STORE_EXTRA_MEMBERS -c wrangler.dashboard.jsonc --env=app-os`.
The old address has none, so a CLI signs in there only with an
@assistant-ui.com email or as staff.
Organization membership isn't enough. The hosted worker answers the catalog
and store-only app folders (`STORE_ONLY_DIRS`:
`public/apps/riff/`, `public/apps/indexical/`, `public/apps/board/`,
`public/apps/prsummary/`) with 401
signed out and 403 to anyone else, and Home shows the store only when the
catalog loads. Every other app folder (Docs, Draw, Files and the rest) stays public,
and install links (`/?install=<url>`) don't go through the store, so they
keep working for everyone. Store-only feeds and builds are read signed in, so
the page reads them from its own address: copies whose manifests name the
old address (Riff before 0.0.7, Indexical, Board) are checked against the
same files on app-os (`updateLocation` in `src/lib/updates.ts`), and the
cloud reads either address's through `STORE_FILES` (`APPOS_STORE_ORIGIN`). It
lists `public/apps/catalog.json` (DID, name, one line, icon, publisher, feed,
bundle; URLs relative to the catalog). "Get" runs the normal install
(`installFromUrl`), so the app is verified against its DID and follows its
manifest's feed. Each `bundle` must be its feed's newest build
(`tests/unit/catalog.test.ts`).

A catalog app's build can also go live by upload, with no commit:
`curl --data-binary @<app>.swbn https://appos.assistant-ui.workers.dev/api/cloud/store/<DID>`.
The signature is the credential: the cloud checks it against the app's DID
and takes only a build newer than the live one, committed or uploaded. The
hosted worker then lists the newest five uploads in the app's feed, beside
its committed builds, and serves the newest build at the app's `bundle` path
(`dashboard/store-uploads.ts`). Only apps with a backend (`appos.actors` or
`appos.server`) can upload, since the cloud stores the build as it stores
any app backend.

## Develop

```sh
pnpm install
pnpm dev        # dashboard on :10031
pnpm sandbox    # sandbox on :10032 (<key>.localhost:10032 per app)
```

## New apps

Every app starts as a copy of the baseline app (`apps/baseline`, a file of notes), which has the features apps share
and nothing else:

- **Auto updates:** its manifest names its own feed, and `pnpm <app>:publish` signs the next build into it
  (`scripts/app-publish.mjs`); appOS updates the app from there.
- **Statewire for sync:** one Statewire host per file (`appos-statewire`'s `statewireFile`) gives the page live state
  and commands; the data lives in the LiveWorker's own SQLite.
- **An MCP server:** the same host, at the file's address + `/mcp` (`appos.mcp`).
- **The CLI:** `appos attach <file link>`, then `appos <app> <tool>`, signed in per app on a personal host.
- **The look:** `appos-ui`.

`pnpm app:new <name> [<Title>]` copies it to `apps/<name>` under the new name, makes the app's signing key and its
`did:web` document, and adds `pnpm <name>:dev` and `pnpm <name>:publish` (the baseline itself is never published). Only what the baseline uses is shared:
`appos-client`, `appos-statewire`, `appos-ui`, `appos-cli`, `apps/static-app.vite.ts` and `scripts/app-publish.mjs`.
An app picks up a change to them on its next publish.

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
  <did>` prints the app's origin.
- **Publish**: `pnpm appos publish <dir> --key <keyfile> [--did <did>] --out
  <dir> [--channel beta]` signs `<name>-<version>-<build>.swbn` into `--out`
  and adds it to the channel's feed there (`updates.json` for stable,
  `updates-<channel>.json` otherwise; made if missing). The build
  (`appos.build`) must be above the feed's highest.
- **Promote**: `pnpm appos promote <dir> --from beta --to stable [--build n]`
  lists the same signed build in another feed, without re-signing.

## Updates

Apps whose signed manifest has `"appos": { "update": "https://…/updates.json" }`
are updated by appOS itself (`src/lib/updates.ts`, the Docs app's
"Updates" page). `updates.json` is `{ "versions": [{ "version", "build", "src" }] }`
(Chrome IWA style plus builds; `src` may be relative). `version` is display
text; the integer `appos.build` orders updates and rollback checks
(`src/lib/swbn/release.ts`; apps without builds order by dot-version, and
any build is newer than those). Channels are more feeds in
`appos.channels`, picked per app in App info. appOS checks on app open, every
6 hours while open, and from App info; it fetches through the app's sandbox
origin, `/__appos/fetch-update`, and the sandbox runs the install checks on
the bundle (`appos:stage` in `sandbox/src/boot.ts`) before appOS stores it.
An update applies at once, open or not: an open app's frame relaunches with
it. An app can also ask for its newest build now with
`appos.checkForUpdate()`. Per app: auto (default), ask, off.

The relay token is created in `.appos-token` (gitignored) and printed when
`pnpm dev` starts. The Docs app's "Build with agents" page has setup for
Codex and Claude Code.

## Bundles on a static host

A signed `.swbn` can run straight from any host that answers HTTP Range
requests (R2, S3, a CDN, GitHub releases, a plain static server) with no
appOS server and without being downloaded whole (`src/lib/swbn/range.ts`).
Open by URL with the `.swbn`'s URL. The host is never trusted: every signer
(`appos sign`/`publish`/`push`/`dev`, and appOS for its own apps) puts a
signed list of each file's place, SHA-256, status and headers in the bundle's
integrity block, beside `webBundleId`, so the existing signature covers it.
Files of 4 MB or more also get a table of 1 MB chunk hashes (written by the
packer under `/__appos/chunks/`), so they stream and seek. The sandbox reads
the head (one small read), checks it like an install, prefetches the small
files in one coalesced read, then serves each request by a range read checked
against the list; content types and headers come from the list; a host
without Range support is read whole once, still checked. Each open reads the
head again, so a newer version at the URL is picked up, and an older one is
refused. The host only needs CORS (`Access-Control-Allow-Origin`) on GETs.

Every appOS host serves the bundles it keeps this way, so the shell opens apps
from their host instead of downloading them (`src/lib/hosted.ts`): the App
Store (`/apps/<app>/*.swbn`; its Open is the primary action), the appOS cloud
(`/api/cloud/bundles/<did>/<hash>`) and personal hosts
(`/appos-host/v1/bundles/<did>/<hash>`, docs/host-contract.md). Install links
and a host's files whose app isn't here open the same way. The app's record
keeps the bundle's URL, hash and signed manifest, no bytes; it is pinned to
that build, and its update feed moves it to the next one. Its backend,
LiveWorkers, share links and GitHub work as for any app: a host that must be
sent the build and lacks it gets it fetched once and checked. "Installed" is
being in your apps: the first open caches every small file the sandbox
checked, so the app opens offline from then on (big media is cached as it
plays). The shell hands the sandbox what it read while adding the app, so a
first open reads nothing twice. Apps installed from their bundle stay as they
are; a bundle signed before file lists, or one the sandbox can't read (the
store's members-only folders), installs whole as before. `pnpm store:resign`
(`appos resign`) signs published builds again with their own key to add the
list without changing the build.

## Accounts

Manage accounts (first in appOS's menu, `/accounts`, `src/pages/Accounts.tsx`)
lists the accounts the shell is signed in to, one per host, none at first:
the appOS Cloud (assistant-ui accounts, `src/lib/cloud.ts`) and other appOS
hosts such as nomOS (`src/lib/live-workers/saved-hosts.ts`). Add account →
appOS Cloud, or Custom… with the host's address (`home.example.com`, or
`you@home.example.com`). A custom host must serve RFC 8414 metadata at
`/.well-known/oauth-authorization-server` naming its own origin as issuer,
its authorization endpoint on that origin and `/appos-host/v1/token`; the
shell then runs the code flow with PKCE and DPoP and comes back to
`/accounts` (the Docs app's "LiveWorkers" page, "Other hosts"). Each file
names its host, so apps keep working with that host's account. Sign out per
account; one host is the default for new files.

## Cloud backends

A bundle can carry LiveWorkers (`appos.actors` in its manifest). The cloud
worker `appos-cloud` (`cloud/`) runs each LiveWorker as a Durable Object facet
with its own SQLite, loaded with
the Worker Loader from the verified bundle. Apps use `appos-client`
(`packages/appos-client`) and, for shared state, `appos-statewire`. A
backend has no URL: apps reach it through the SDK's handle
(`backend.fetch`, `backend.connect`), which the shell relays to
`/api/cloud/app/*` with the app's token (`src/lib/backend.ts`). Sign-in
is assistant-ui accounts (aui-auth, origin client). Design, rules and
operations: `docs/backend.md`; for app authors: the Docs app, "Cloud
backends". The example is `examples/draw` (signed:
`examples/draw.swbn`, `pnpm draw:sign`; its feed on the demo:
`public/apps/draw/`, from `pnpm appos publish examples/draw --key
~/.config/appos/keys/simonfarshid-draw.pem --out public/apps/draw`).

```sh
pnpm test:cloud      # dashboard, sandbox and cloud under wrangler dev, mock accounts
pnpm cloud:deploy    # deploy the cloud worker (before the sandbox and dashboard)
```

`pnpm test:cloud` starts its own stack: the dashboard on :10071, the sandbox
and cloud on :10072 and mock accounts on :10125 (`tests/cloud/ports.ts`).
When those ports are busy, for example because another worktree is running
the suite, the run takes the next free base (10171, 10271, …) and prints it.
Each base gets its own wrangler dev registry and test configs under
`.wrangler/test-<base>/`, so parallel runs never reach each other's workers.
A run that starts its stack starts it on fresh storage there.
`APPOS_TEST_PORT_BASE` pins the base, and only then does the run reuse
servers already listening on those ports (and their storage):

```sh
APPOS_TEST_PORT_BASE=10471 pnpm test:cloud   # :10471, :10472 and :10525
pnpm test:cloud tests/cloud/harvest-api.spec.ts --project=api   # one file
pnpm cloud:mcp harvest list '{"status":"new"}'   # call an app's MCP tool by hand
```

Name a project with `=`: Playwright 1.64 reads every word after `--project `
as another project name. `pnpm cloud:mcp <app> <tool> [<json>] …` builds
`apps/<app>`, opens a file of it as a new person, signs an MCP client in to
its `/mcp` through appOS's OAuth and calls each tool in turn, printing the
answers (`tests/cloud/try-mcp.spec.ts`).

## Next.js apps

An unchanged Next.js app builds into an appOS app: `pnpm appos pack|sign|push|dev
<dir>` on a Next.js folder runs `next build` with appOS's build adapter
(`NEXT_ADAPTER_PATH`, `appos-host/next`), which writes `.next/appos/`.
Prerendered pages and static files become the bundle; route handlers become
one `export default { fetch }` module, the app's server Worker in the appOS cloud
(in the page when there is no cloud). `streamText({ model: "openai/gpt-5" })`
keeps the AI SDK's stock gateway provider; appOS's AI gateway answers it,
with the user's own AI key and the app's daily spend limit.
Server env goes to the cloud with `appos secrets`. `next dev`, `next build`
and Vercel are untouched. Design, mapping and limits: `docs/nextjs.md`;
example: `examples/next-hello`.

## AI, voice and permissions

Apps ask appOS for capabilities by type, never by provider
(`src/lib/capabilities/`, the Docs app's "AI, voice and permissions"):
`apposModel(id)` (`appos-client/ai-sdk`) is an AI SDK language model the
shell serves over a port, `appos.voice.transcribe()` streams text from the shell's microphone.
The shell picks the provider from Settings → AI & voice (the user's
Anthropic key; on-device speech or ElevenLabs), holds the keys in its own
IndexedDB, and asks once per app (`src/lib/permissions.ts`, grants keyed by
DID, revocable in Settings and App info). A granted microphone also puts
`allow="microphone"` on the app's frame from its next launch.

## Embedding apps in a website

`packages/appos-host` lets any website be an app's shell:
`<AppOSApp src="…/app.swbn" services={{ ai: aiGateway({ url: "/api/ai" }) }} permissions={{ ai: "granted" }} />`.
The app runs unchanged in this sandbox, on its own origin; the site answers
its capability calls with its own services (`@assistant-ui/appos/server` is the
gateway end) and sets default permissions. Signed `.swbn` bundles keep their
DID; unsigned `.wbn` bundles from the site itself run on the origin of their
URL (`appos pack`, or `pack()` from `@assistant-ui/appos/pack`). The site's origin must
be an allowed sandbox parent (`sandbox/src/config.ts`). `colorScheme` passes
the site's light or dark to the app as the iframe's CSS `color-scheme`: the
app sees it as plain `prefers-color-scheme`, from its first paint. Design, security model
and limits: `packages/appos-host/GUIDE.md`. Published on npm as `@assistant-ui/appos`.

## Riff

`apps/riff` is Riff (live conversation map) as an appOS app: each recording
is a local file, Riff's server engine runs in the page, AI and voice come
from the shell. `pnpm riff:publish` signs a dev build (did:key,
`~/.config/appos/keys/riff.pem`) into `~/.appos/docs-feed/riff`, which the
local feed server (`pnpm docs:serve`) serves on the tailnet. Install link:
`https://app-os.assistant-ui.workers.dev/?install=https://mac-mini.taile68139.ts.net:10061/riff/riff.swbn`.
`pnpm riff:publish --release` signs a release into `public/apps/riff/`, the
App Store's copy: commit it and push to main. Store installs update from
`https://app-os.assistant-ui.workers.dev/apps/riff/updates.json` (members
only; the dashboard fetches its own origin's feeds with the sign-in). Riff
needs the person's own Anthropic key in Settings → AI & voice.

Riff opened at `/embed` (the boot's `path`) shows one finished conversation,
read-only, that its parent page sends: it posts `{ type: "riff:embed-ready" }`
to the parent's origin, takes `{ type: "riff:embed", title, segments,
subjectsText, speakerName? }` from that window only, and answers one it can't
read with `riff:embed-failed`. It stores nothing and asks the shell nothing.
nomOS's Calls page uses it (`apps/riff/src/lib/embed.ts`).

## PR Summaries

`apps/prsummary` is pr-summary (github.com/assistant-ui/pr-summary) as an
App Store app: paste a PR link, Claude explores the PR with bash and writes
one scannable page, drawn with pr-summary's review blocks. It all runs in
the app's frame: the PR comes from GitHub with the person's own token (kept
in the app's storage on that device), just-bash holds the PR's files in
memory, and Claude is appOS's AI capability on their own Anthropic key and
the app's spend limit. `vendor/` is pr-summary's core and review block
views, copied unchanged. Store-only, so its DID is a did:key and its feed is
on app-os (`https://app-os.assistant-ui.workers.dev/apps/prsummary/updates.json`),
which members fetch signed in. Release: `pnpm prsummary:publish` (key
`~/.config/appos/keys/appos-prsummary.pem`, nomOS secret
`APPOS_PRSUMMARY_KEY`); commit and push. Tests:
`tests/unit/prsummary.test.ts`.

## Markdown

`apps/markdown` (did:web:appos.assistant-ui.workers.dev:apps:markdown, DID
document `public/apps/markdown/did.json`) is a Markdown viewer and editor:
each file is one document, kept in the app origin's IndexedDB under the
live file id, titled by its first H1. New makes a file; Import or a dropped .md
fills an empty one, else opens as a new file; Copy link moves the document
to the cloud, shared by link, and copies its short link.
Install: `https://app-os.assistant-ui.workers.dev/?install=/apps/markdown/markdown.swbn`.
Release: `pnpm markdown:publish` signs the next build into
`public/apps/markdown/` with `~/.config/appos/keys/appos-markdown.pem`
(nomOS secret `APPOS_MARKDOWN_KEY`); commit and push.

Live files shared by link, `/f/<id>#k=<key>`, have no owner and need no
account: the link is the capability, and anyone who has it opens the document
and edits it live (`appos.shareFile()`, `appos.liveText()`; docs/backend.md,
"Shared by link"). The key stays in the fragment, so no server sees it. Old file links,
`/a/<app DID>/<name>#d=<data>`, still open (`appos.launchData()`), but
Markdown no longer makes them.

## Bakeoff

`apps/bakeoff` (did:web:appos.assistant-ui.workers.dev:apps:bakeoff) runs a coding agent on a prompt and shows what it
built, for reading where our docs and APIs trip agents up. You write a prompt and pick an agent (Claude Code for now)
and its model; a runner takes the run, and the agent starts in a fresh empty repository with one empty commit and runs
on exactly that prompt to its end. Whatever it left uncommitted is then committed, and the run's page shows its files as
a tree beside each file whole, in color (from an empty start, that is the whole diff; lockfiles, generated files and
files past 400 lines start collapsed), its commits, and its output as a conversation drawn with assistant-ui: what the
agent said in Markdown, and each tool call with its result.

- **The file** (`backend/`): the runs live in its SQLite; the page's state is every run's row, and a run's output,
  files and commits are a keyed Statewire document the page asks for when it opens the run (`open(id)`). Runners and
  agents use its MCP tools: `start`, `list`, `get`, and a runner's `claim`, `log`, `add_files` and `finish`, waking on
  `queued` with `wait_for_events`.
- **The runner** (`runner/runner.ts`, `pnpm bakeoff:runner` builds it into one file): an agent on the file signed in
  as the appOS CLI is, which runs each run in a Docker container that sees only the run's folder and the internet. A
  firewall set before the agent starts (`runner/firewall.sh`) refuses this machine, its LAN, its tailnet and
  host.docker.internal, and the agent runs as an unprivileged user with every capability dropped, so it can't undo it.
  Its only credential is the agent's token. What it built is read in a second container with no network
  (`runner/collect.mjs`); nothing of a run's is read on the machine itself.
- **Craft runs** (`backend/src/craft.ts`, `runner/craft.ts`): pick Craft and Bakeoff hands the prompt to
  [Craft Anything](https://github.com/storytold/craft-anything), which studies a web address (or nothing) and has
  Claude Code rebuild it. Clean room (what a visitor sees) is the default; Deep reads the target's own code and runs only
  on this computer. "Run on" says which runner takes it: this computer's, or appOS Cloud's. The runner drives
  `craft-anything-cli mcp` in the run's container (the image has it and Chromium), shows its four steps, turns its
  questions and approvals into cards you answer on the page, keeps its check pictures, and on Ready signs the site it
  built as an appOS app you can open.

**appOS Cloud's runner** takes the craft runs queued for appOS Cloud (`runner/cloud.ts`). It runs only Clean room
crafts of a web address and fails anything else at once. Claude Code there pays from an API key, never anyone's Claude
subscription, and the runner won't start with `CLAUDE_CODE_OAUTH_TOKEN` set. It takes at most `BAKEOFF_CONCURRENCY`
runs at once (2 unless set, at most 8), each as a user of its own that no other run can reach, and stops each past
`BAKEOFF_RUN_MINUTES` (30) or `BAKEOFF_RUN_TOKENS` (2,000,000). The token count is Craft Anything's, kept where the
builder could change it, so give the key a spend limit of its own: that one the builder can't get past. Build its image with `pnpm bakeoff:cloud-image`, then on a
container host, with the key in the environment:

```sh
docker run -d --name bakeoff-cloud --restart unless-stopped --cap-add NET_ADMIN --sysctl net.ipv6.conf.all.disable_ipv6=1 --shm-size 2g -e ANTHROPIC_API_KEY -e ANTHROPIC_BASE_URL -e BAKEOFF_CONCURRENCY -e BAKEOFF_RUN_MINUTES -e BAKEOFF_RUN_TOKENS -v bakeoff-cloud:/data bakeoff-cloud-runner --kind cloud <the Bakeoff file's CLI URL>
```

On its first start it signs in as the appOS CLI does: `docker logs bakeoff-cloud` shows the link and code to approve.
The sign-in stays in the `bakeoff-cloud` volume. Leave `ANTHROPIC_API_KEY` unset and set `ANTHROPIC_BASE_URL` to go
through a gateway.

In the App Store. Release: `pnpm bakeoff:publish` (key `~/.config/appos/keys/appos-bakeoff.pem`); commit and push.
Install: `https://app-os.assistant-ui.workers.dev/?install=/apps/bakeoff/bakeoff.swbn`. Tests: `tests/unit/bakeoff.test.ts`, `tests/unit/bakeoff-craft.test.ts`.

## Tracelake

`apps/tracelake` (did:web:appos.assistant-ui.workers.dev:apps:tracelake) keeps your coding agents' sessions (Claude
Code, Antigravity CLI) as the agents wrote them, byte for byte, and reads each one as an ATIF v2.0 trajectory (Harbor's
Agent Trajectory Interchange Format, the RFC 0004 draft). The raw files are the record; ATIF is made from them each time
a session is read, so a better converter needs no re-import.

- **The CLI** (`cli/tracelake.ts`, `pnpm tracelake:cli` builds it into one file): the app carries it (manifest
  `appos.cli`), published beside its DID document at `https://appos.assistant-ui.workers.dev/apps/tracelake/tracelake.mjs`.
  The page's Import (top bar, and the empty list) shows one line to paste into a terminal, with nothing installed but
  Node: it puts `tracelake` in `~/.local/bin` and runs `tracelake login <this file's address>`. That signs in to this
  file alone (docs/oauth.md, "Device sign-in"): it prints a link and a code, the file's owner approves on appOS's page
  from any device, and it reaches only the file's `/api`. An agent can run it with no terminal and no browser, and its
  owner approves the link it prints; Settings, Accounts lists it, where the owner signs it out. On a host that doesn't
  offer that (a personal host), it is the host's own CLI sign-in for the app. Then `tracelake import [--since 14d]`,
  safe on a schedule, with no one there. It finds the agents' session files (with Claude Code's sub-agent logs and saved
  tool outputs), newest sessions first, and sends each file's new bytes as zstd frames at the offset the file holds, so
  a rerun sends nothing new and a stopped run resumes.
- **The file** (`backend/`): one blob per raw file (`env.appos.blobs`, appended frame by frame) and a row per file and
  session in its SQLite, summarized as lines arrive (title, folder, model, tokens). The page's Statewire state is the
  session list; MCP has `sessions`. A file starts with 1 GB of room for blobs (two weeks of one busy machine's Claude
  Code sessions is about that, compressed); as it fills, its owner gets Make room on the page (`appos.requestStorage`,
  up to 20 GB in the cloud). The CLI stops cleanly when the file is full, and the next run goes on.
- **The converters** (`packages/atif`): Claude Code and Antigravity CLI to ATIF, with Harbor's converters' mappings
  (Apache-2.0). The page (`src/viewer.tsx`) fetches a session's raw files and converts them in the browser.

Release: `pnpm tracelake:publish` (key `~/.config/appos/keys/appos-tracelake.pem`), which publishes the CLI with the
build; commit and push.
Install: `https://app-os.assistant-ui.workers.dev/?install=/apps/tracelake/tracelake.swbn`. Tests: `tests/unit/tracelake.test.ts`.

## Switchboard

`apps/switchboard` (did:web:appos.assistant-ui.workers.dev:apps:switchboard) is one MCP endpoint for every tool your
agents use (AUI-721). A file holds your connections: remote MCP servers by URL, each with a key if it needs one. Any
agent that signs in at the file's address plus `/mcp` (appOS's OAuth, docs/oauth.md) sees every connection's tools as
`<connection>.<tool>`, and every call lands in the file's log and raises `called`.

- **The file** (`backend/`): connections, their keys, each one's tool list and the log live in its SQLite
  (`store.ts`). A key never reaches the page's state, a tool list or the log; it goes only as `Authorization: Bearer`
  to its own connection, with redirects refused. The owner adds, changes and removes connections; owner and editors
  call tools; viewers read. `switchboard.connect { name, url }` lets the owner's agent add a connection without a key;
  keys are typed only on the page.
- **Connections** (`upstream.ts`): every kind answers `tools()` and `call()`. v1 has remote MCP servers, reached from
  the cloud through the Gateway (`appos.network: "public"`, cloud/egress.ts). A runner, for tools the cloud can't
  reach, is the next kind behind the same two calls.
- **Signing in** is appOS's standard MCP OAuth at the file's address, so any MCP client, or a CLI layer wrapping one,
  finds it unaided: 401 with `resource_metadata`, then RFC 9728 and RFC 8414 metadata, PKCE, and client metadata
  documents or dynamic registration. A box with no browser has two ways in: `claude mcp login <name> --no-browser`,
  where you paste back the address the browser on another machine ends on; or `appos attach '<address>'`, which signs
  in by device code, then `appos switchboard <connection>.<tool> --<arg> <value>`. Switchboard has no CLI of its own.

In the App Store. Release: `pnpm switchboard:publish` (key `~/.config/appos/keys/appos-switchboard.pem`); commit and
push. Install: `https://app-os.assistant-ui.workers.dev/?install=/apps/switchboard/switchboard.swbn`. Tests:
`tests/unit/switchboard.test.ts`.

## CodeStorage

`apps/codestorage` (did:web:appos.assistant-ui.workers.dev:apps:codestorage,
DID document `public/apps/codestorage/did.json`) is git in appOS: each file
is one repository, and the file's LiveWorker (`appos.actors.Repo`,
`apps/codestorage/backend/`) is its git server. The repository is a bare git
repo whose files (refs, objects, packs) live in the LiveWorker's own SQLite
in 1 MB parts (`backend/sqlfs.ts`), written through isomorphic-git
(`src/git.ts`).

- **Git from anywhere:** once the file's owner opens it to the web
  (`appos.openWeb`, appOS's own prompt, docs/backend.md "Open to the web"),
  stock git reaches `fetch()` at the file's address plus `.git`:
  `git clone https://appos.assistant-ui.workers.dev/simon/new-repository.git`
  (folders and spaces percent-encoded: `…/simon/My%20Work/Engine%20room.git`;
  the Clone page adds a folder name to `git clone` when the name has spaces).
  Rename or move the file and the URL changes: `git remote set-url origin <new>`.
  Files on other hosts have no address, so no clone URL yet: Download bundle.
  Fetch and clone speak protocol v2 (git 2.26+, or `-c protocol.version=2`);
  push is receive-pack, its pack stored as it came, refs moved by
  compare-and-swap in one transaction (`backend/smart-http.ts`). Bodies
  are read with a cap, gunzipped as they stream (`backend/body.ts`): a push
  up to 12 MB, or 24 MB one at a time (what storing and indexing its pack fits
  in a Worker's 128 MB; past it, refused in git's words), a fetch's
  negotiation and the app's own calls up to 8 MB, an upload part 1 MB; past
  it, 413, so a small gzip bomb stops at the cap. A pushed file may be up to
  100 MB: past 16 MB it's hashed as it inflates, never held whole, and clones
  get it as it's stored; the app doesn't show it.
- **Members, signed in:** a repository nobody opened to the web clones for
  its members through appOS's own sign-in. Once per machine,
  `node scripts/appos.mjs git-setup` (or `appos git-setup`) points git at
  `appos git-credential`; the first clone of each file opens appOS to allow
  git there, and the helper keeps and refreshes that file's token
  (docs/oauth.md, "git"). The token is the file's: the person's role, capped
  on every request, listed and revoked in the Share sheet.
- **Auth:** git access tokens each member makes in the app (Clone → Git
  access tokens), per repository, stored hashed and shown once, given as the
  HTTP password (any user name). Owners and editors push; viewers fetch (a
  viewer's push gets git's "remote error: You can fetch from this repository,
  not push to it."). A token stops when revoked or when its person loses
  access to the file. No token, a wrong one, or no access: the same 401 with
  a Basic challenge as an address that names nothing. A CLI signed in by
  device login uses git at the file's CLI URL with its app token
  (`http.extraHeader`). The app's own calls (`/api/…`) are on the signed-in
  path only.
- **The app** reads and writes the server's repository (`src/server.ts`), laid
  out like a code host's repository pages. Code: the home page with the
  branch picker, the latest commit, each file and folder with the commit that
  last changed it, the README rendered under them (`src/markdown.ts`, HTML
  through an allowlist), and About (description, languages by bytes,
  contributors); folders with breadcrumbs; files with line numbers,
  highlighting, Raw, Copy and their history; edits, uploads and deletes
  collected as changes, one commit. Commits by day, with diffs. Branches.
  Insights: commits over time, contributors, languages (`src/insights.ts`).
  Clone (the URL with Copy, Make clonable, tokens), Repositories. The read
  queries behind these (each row's last commit, a path's history, activity,
  languages) are in `src/git.ts` and run on the server. Uploads past the 1 MB a request
  through appOS carries go up in parts. A file from v1 keeps its repository
  on this device (IndexedDB, `src/store.ts`) and offers Move to server: a new
  file on the server takes in its history (a bundle, uploaded in parts), name
  and draft, and the old file empties.
- Install: `https://app-os.assistant-ui.workers.dev/?install=/apps/codestorage/codestorage.swbn`.
  Release: `pnpm codestorage:publish` signs the next build into
  `public/apps/codestorage/` with `~/.config/appos/keys/appos-codestorage.pem`
  (nomOS secret `APPOS_CODESTORAGE_KEY`); commit and push.
- Tests: `tests/unit/codestorage*.test.ts`, `tests/e2e/codestorage.spec.ts`
  (on this device), `tests/cloud/codestorage-git.spec.ts` (stock git: clone,
  push, pull, fetch, branches, tags, force, auth) and
  `tests/cloud/codestorage-ui.spec.ts` (the prompt, tokens, Move to server).

## TraceHub

`apps/tracehub` (did:web:appos.assistant-ui.workers.dev:apps:tracehub, DID document
`public/apps/tracehub/did.json`) is a TraceHub host of your own: each file is one host, and a person's home file,
`…/<handle>/TraceHub`, is the address `tracehub setup` asks for. The tracehub CLI signs in to that file through
appOS's OAuth (its client document is `https://tracehub.aui.dev/cli/appos-client.json`) and uploads, retracts and
reads at the file's address with the hosted API's own routes (`backend/index.ts`): `PUT
/repos/<owner>/<repo>/traces/<id>/sessions/<name>` (gzipped: appOS takes 1 MB a request), `PUT
…/commits/<sha>/traces/<id>`, `DELETE …/traces/<id>`, and `GET /t/…` and `/c/…` with `.json`.

- **Who:** as on tracehub.aui.dev, a repository's traces are for people with write, maintain or admin access to it on
  GitHub (`backend/access.ts`), asked as each caller through appOS's GitHub (`appos.github` in the manifest), among
  the people the file is shared with; only who uploaded a session replaces or retracts it. The page has appOS connect
  GitHub and ask for it once. Without a GitHub App there are no pull request pages, checks or attached context.
- **The CLI:** the app serves the tracehub CLI (`appos.cli`, docs/appos-cli.md "An app's own CLI") at
  `https://appos.assistant-ui.workers.dev/apps/tracehub/tracehub.mjs`, and the page shows the line that installs it
  and runs `tracehub setup --host <the file's address>`. `cli/vite.config.ts` builds it into one file from
  assistant-ui/tracehub's src/ at the commit `upstream/` is copied from (it needs that checkout, `TRACEHUB_REPO`,
  default `~/code/tracehub`), with `TRACEHUB_BUNDLE` naming its version and that URL: its Git hooks run the file, and
  `tracehub upgrade` downloads it again from the app, never from npm. It keeps the sign-in above (the browser, once).
- **TraceHub's own code:** the trace format, redaction, storage and pages are copies from assistant-ui/tracehub in
  `apps/tracehub/upstream/` (`pnpm tracehub:sync [<commit>]`; change them there). Storage runs on the file's SQLite
  (gzipped, in 1 MB parts) and redacts on write and read as the hosted Worker does. A trace shows in TraceHub's own
  page, rendered here and shown in a sandboxed frame without the app's origin.
- Install: `https://app-os.assistant-ui.workers.dev/?install=/apps/tracehub/tracehub.swbn`, or Get in the App Store.
  Release: `pnpm tracehub:publish` signs the next build into `public/apps/tracehub/` with
  `~/.config/appos/keys/appos-tracehub.pem`, and builds and publishes the CLI beside it; commit and push.
- Test: `tests/unit/tracehub-access.test.ts`, `tests/cloud/tracehub-ui.spec.ts` (`APPOS_SHOTS=<dir>` for screenshots).

## Shared frames

A frame on the canvas (a rectangle around windows) can be shared: right-click
inside it → Share…, pick Can view or Can edit, Create link. The link,
`/share/<id>#k=<key>`, opens a viewer in any browser, signed in or not: the
frame's notes, windows (pictures refreshed every 2 s: Browser pages, and in
Desktop builds with `shell.capture` any window that's clear on screen;
terminals otherwise as text; other apps as their icon) and everyone's
cursors, live. With Can edit, guests move notes and windows, focus windows
and add text (double-click). The owner switches access, sees who's there and
stops sharing from the frame's badge. "Simulate guest" adds a pretend guest
for demos (local to the owner's page, but guests see it too).

The cloud's ShareRoom (`cloud/share.ts`, one Durable Object per share) keeps
only the owner, a hash of the key and the access level, and relays messages;
it refuses view-only guests' edits. The owner's page applies edits inside
the frame only. Wire format and checks: `src/share/protocol.ts`. Creating a
share needs a sign-in. Tests: `tests/unit/share.test.ts`,
`tests/cloud/share.spec.ts` (access, server-side) and
`tests/cloud/share-ui.spec.ts`.

## Docs app

The docs are their own signed appOS app, `apps/docs` (did:web:simonfarshid.com:apps:docs,
`https://simonfarshid.com/apps/docs/did.json`). The dashboard has no docs of
its own. Install it from
`https://app-os.assistant-ui.workers.dev/?install=/apps/docs/docs.swbn`, or
the share link `https://app-os.assistant-ui.workers.dev/a/did:web:simonfarshid.com:apps:docs`
(found through the DID document's `AppOSUpdates` service). Installed copies
update from `https://appos.assistant-ui.workers.dev/apps/docs/updates.json`
like any app.

- Pages: one Markdown file per page in `apps/docs/content/`, in file name
  order; the first `# ` heading is the title. A folder is a sidebar section:
  `01-spec/` is "Spec" (`01-spec/01-app-files.md` → `#/spec/app-files`),
  `02-essays/` is "Essays". Old flat links (`#/signing`) redirect to the
  moved page. Link pages relative to the file, as `[Updates](03-updates.md)`
  or `[Signing](../01-spec/02-signing.md)`; a link to a missing page fails
  the build. `<!-- appos:tools -->` lists the agent tools
  from `src/lib/tool-defs.ts`.
- Preview: `pnpm docs:dev` (http://127.0.0.1:10062, reloads on save).
- Release: `pnpm docs:publish` (`--minor`, `--major` or `--version 0.1.0`;
  patch by default) builds, signs with
  `~/.config/appos/keys/simonfarshid-docs.pem` (or the nomOS secret
  `APPOS_SIMONFARSHID_DOCS_KEY`), and writes `public/apps/docs/docs-<v>-<build>.swbn`,
  `docs.swbn` and `updates.json`. The build is one above the highest in the
  release and dev feeds. Commit and push to `main`; CI deploys the
  dashboard Worker, which serves `/apps/` uncached. The key stays local:
  CI only deploys files already signed.
- Dev channel: `pnpm docs:publish --local` (`--watch` to republish on
  every save) signs `<next patch>-dev` builds into `~/.appos/docs-feed`, the
  `dev` channel in the manifest's `appos.channels` (`--base`, default
  `https://mac-mini.taile68139.ts.net:10061`, or `APPOS_DOCS_LOCAL_BASE`).
  Pick "Dev" under Channel in App info to follow it. `pnpm docs:serve` serves that folder on
  127.0.0.1:10061. A dev dashboard (`pnpm dev` + `pnpm sandbox`) follows it
  through the normal update path: dev builds and the local sandbox accept
  the feed origins in `VITE_APPOS_DEV_UPDATE_ORIGINS` (default the tailnet
  URL above and `http://127.0.0.1:10061`). Install the first local version
  by dropping `~/.appos/docs-feed/docs.swbn` on it. The deployed sandbox
  never fetches these: Cloudflare can't reach the tailnet, and production
  takes only https on 443.

## Install as an app

appOS is a PWA. iPhone: open it in Safari, Share, Add to Home Screen (it
then gets persistent storage). Desktop Chrome or Edge: the install icon in
the address bar, or Install appOS in the appOS menu (click the appOS tab on Home). Installed on Chromium, it opens
`.swbn`/`.wbn` files (`file_handlers`): they run.

- `public/manifest.webmanifest`, icons in `public/icons/` (redraw with
  `node scripts/icons.ts`), iOS meta tags in `index.html`.
- Service worker: `pwa/sw.js`, emitted into production builds by
  `scripts/pwa.ts` with the precache list and a version hash. It precaches
  the shell, goes network first for pages (the cached shell offline) and
  cache first for `/assets/`, and leaves `/__appos/` alone. Dev never
  registers it.
- Updates: a new deploy installs in the background and appOS reloads into
  it at once (`src/lib/pwa.ts`); open apps come back and relaunch. "Update
  available, Reload" shows only if that doesn't take. It checks when appOS
  comes to the front, and hourly.
- The document never scrolls: the shell is fixed to the visual viewport,
  pages scroll in `.main`, apps in their frames, and the header pads for
  the notch (`viewport-fit=cover`, `src/lib/viewport.ts`).

## Deploying the sandbox

The sandbox runs as the Cloudflare Worker `appos-sandbox`, one origin per app
at `https://<app-key>.apps.auiusercontent.com`.

```sh
export CLOUDFLARE_ACCOUNT_ID=5c52327048f352f85fb041947c406ab4
pnpm sandbox:deploy   # builds sandbox/dist, then wrangler deploy
```

- `sandbox/wrangler.jsonc`: route `*.apps.auiusercontent.com/*` on the
  `auiusercontent.com` zone, static assets from `sandbox/dist`.
- `sandbox/api.ts`: same-origin `/__appos/did?id=<did>` (fetches did:web
  and did:plc documents: HTTPS, no redirects, JSON, 64 KB, 5 s, never
  cached), `/__appos/fetch-update?type=manifest|bundle&url=…` (update
  manifests and bundles for allowed dashboards only: HTTPS on 443 to a
  public host, no redirects, 256 KB / 32 MB, 10 s / 60 s, served inert),
  `/__appos/remote?base=…&url=…` and `/__appos/remote-manifest?base=…`
  (apps from a URL, `src/lib/remote.ts`: only on the origin whose label is
  the hash of `base`, only from that server, GET, no cookies, same-origin
  redirects, web app file types only (415), 10 MB, 20 s, served inert,
  rate limited per client IP + host (120/min) and per host (600/min) with
  the `REMOTE_CLIENT_LIMIT` / `REMOTE_HOST_LIMIT` bindings (429); the
  manifest one for allowed dashboards) and `/__appos/dns` (DoH for `_appos` TXT; unused for now).
  The service worker serves an app from a URL by fetching each path
  through `/__appos/remote`; the boot page (`appos:remote`) checks the
  origin's label is the hash of that URL first.
- `sandbox/worker.ts`: adds `Service-Worker-Allowed: /` to `sw.js`,
  `Cache-Control: no-cache` to `sw.js` and the HTML pages, a CSP on the HTML
  pages, and long caching on the hashed assets. Paths with no file get
  `index.html`, the "no app here" page.
- Allowed dashboards: `ALLOWED_PARENTS` in `sandbox/src/config.ts`. The boot
  page checks it and the worker turns it into CSP `frame-ancestors`. Add a
  new dashboard origin there and redeploy. The signature check, not this
  list, is what protects each origin; test dashboards on :10071 are listed.

Point a dashboard at the live sandbox with:

```sh
VITE_APPOS_SANDBOX_ORIGIN='https://{key}.apps.auiusercontent.com' pnpm dev
```

One-time zone setup (already done):

- DNS: `CNAME *.apps.auiusercontent.com → auiusercontent.com`, proxied.
- TLS: Universal SSL only covers one level of subdomain, so an advanced
  certificate pack covers `auiusercontent.com, *.apps.auiusercontent.com`
  (Google CA, TXT validation, 90 days, auto-renewing). It uses the zone's
  existing Advanced Certificate Manager subscription.
- `*.auiusercontent.com` is on the Public Suffix List, so each
  `<key>.apps.auiusercontent.com` is its own site.

## Demo deployment

The public demo is the Cloudflare Worker `appos` at
https://appos.assistant-ui.workers.dev. It serves the production build of
the dashboard, pointed at the deployed sandbox.

```sh
export CLOUDFLARE_ACCOUNT_ID=5c52327048f352f85fb041947c406ab4
pnpm deploy:dashboard   # tsc, vite build with the live sandbox origin, wrangler deploy
```

- `wrangler.dashboard.jsonc`: `workers_dev` only, no routes, no preview
  URLs. Static assets from `dist/`, unknown paths get `index.html`.
- `dashboard/worker.ts`: CSP (frames only from
  `https://*.apps.auiusercontent.com`, no framing of the dashboard),
  `nosniff`, `Referrer-Policy`, and a 404 for every `/__appos/` path.
- The origin is in `ALLOWED_PARENTS`. A new demo origin needs adding there
  and `pnpm sandbox:deploy`.
- The dev relay lives in the Vite dev server, so the demo has no MCP
  server, `appos push` or token. The relay client never runs in a
  production build. WebMCP and
  `window.appos` tools work, since they run in the page.

## CI/CD

Every push to `main` deploys production right away
(`.github/workflows/deploy.yml`; also runs from the Actions tab). One deploy
at a time, never cancelled halfway; a newer push replaces an older one still
waiting, and a run whose commit is no longer the head of `main` skips.
`pnpm cloud:deploy`, `pnpm sandbox:deploy`, then `pnpm deploy:dashboard`
(which typechecks), then a check that
https://appos.assistant-ui.workers.dev and
`https://ci-smoke.apps.auiusercontent.com/__appos/boot.html` return 200.

Tests do not run on push. Run them on demand with `gh workflow run test.yml`
(`.github/workflows/test.yml`): `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`
and `pnpm test:cloud` in headless Chromium (and WebKit for the iPhone layout)
against local servers and a production preview on :10091 (retries 2). Tests
that need the deployed sandbox skip. Failures upload `test-results/`.

Repo settings:

- Secret `CLOUDFLARE_API_TOKEN`: the `appos-ci-deploy` token. Scopes:
  Workers Scripts Edit on the account, Workers Routes Edit on the
  `auiusercontent.com` zone. Nothing else. Expires 2027-11-16.
- Variable `CLOUDFLARE_ACCOUNT_ID`: `5c52327048f352f85fb041947c406ab4`.

Roll back a bad deploy:

```sh
export CLOUDFLARE_ACCOUNT_ID=5c52327048f352f85fb041947c406ab4
pnpm exec wrangler deployments list -c wrangler.dashboard.jsonc
pnpm exec wrangler rollback <version-id> -c wrangler.dashboard.jsonc
pnpm exec wrangler rollback <version-id> -c sandbox/wrangler.jsonc  # sandbox
```

Then revert the commit on `main`, or the next push deploys it again.
