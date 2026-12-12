# The App Store and the hosted appOS

## Members only

The hosted appOS is for members only for now (`APPOS_MEMBERS_ONLY` in
`wrangler.dashboard.jsonc`, `dashboard/members-only.ts`): its page, its code
and the signed-in cloud routes answer only the App Store's members below.
Anyone else gets a page that offers sign-in, and a CLI signed in as anyone
else gets 403 `not-a-member` from the cloud. What programs fetch is
unchanged: sign-in, the CLI's and hosts' routes, webhooks, signed uploads,
bundles, agents' OAuth, files' addresses, public app folders, the CLI's
package, and the manifest and icons. Remove the variable to open appOS up.

## Its addresses

appOS lives at `https://appos.assistant-ui.workers.dev`: the page and
everything programs fetch, and the host in app IDs, update feeds and the
URLs the cloud makes. From Dec 2 to Dec 11 the page lived on
`https://app-os.assistant-ui.workers.dev` (AUI-602); that Worker still
serves the same build until it becomes a redirect to appos (AUI-853).

## The App Store

The App Store (`src/store`) is built in, in Apps for people signed in with
a verified email, @assistant-ui.com or one the dashboard worker's
`STORE_EXTRA_MEMBERS` lists (comma separated), or as accounts staff
(`dashboard/store.ts`).
Set the list with
`wrangler secret put STORE_EXTRA_MEMBERS -c wrangler.dashboard.jsonc --env=""`;
without it, only @assistant-ui.com emails and staff get in, a CLI's
sign-in too.
Organization membership isn't enough. The hosted worker answers the catalog
and store-only app folders (`STORE_ONLY_DIRS`:
`public/apps/riff/`, `public/apps/indexical/`, `public/apps/board/`,
`public/apps/prsummary/`) with 401
signed out and 403 to anyone else, and Home shows the store only when the
catalog loads. Every other app folder (Docs, Draw, Files and the rest) stays public,
and install links (`/?install=<url>`) don't go through the store, so they
keep working for everyone. Store-only feeds and builds are read signed in, so
the page reads them from its own address: copies whose manifests name
app-os (Riff 0.0.7 on, PR Summaries) are checked against the same files on
appos (`updateLocation` in `src/lib/updates.ts`), and the
cloud reads either address's through `STORE_FILES` (`APPOS_STORE_ORIGIN`). It
lists `public/apps/catalog.json` (DID, name, one line, icon, publisher, feed,
bundle; URLs relative to the catalog). "Get" runs the normal install
(`installFromUrl`), so the app is verified against its DID and follows its
manifest's feed. Each `bundle` must be its feed's newest build.

## Going live by upload

Every app's build goes live by upload: `pnpm app publish <app>` (docs/making-apps.md, "Releasing"), or
`curl --data-binary @<app>.swbn https://appos.assistant-ui.workers.dev/api/cloud/store/<DID>`.
The signature is the credential: the cloud checks it against the app's DID
and takes only a build newer than the last upload. The hosted worker then
lists the newest five uploads as the app's feed and serves them at the app's
paths: the newest at its `bundle` path, each at its own file name, and the
CLI an app names (`appos.cli`) from the newest build
(`dashboard/store-uploads.ts`). It takes uploads for the catalog's apps, any
`did:web:appos.assistant-ui.workers.dev:apps:<name>` whose `did.json` is in
`public/apps/<name>/`, and the did:key Board.
