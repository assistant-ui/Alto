# Updates and bundles on a static host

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
`appos.checkForUpdate()`. Per app: auto (default), ask, off. An app its host
serves whose build's file is gone (404 or 410: feeds prune old builds) moves
to its feed's newest whatever the setting, through the same checks, since the
build it kept no longer exists.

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
store's members-only folders), installs whole as before. `appos resign` signs
a build again with its own key to add the list without changing the build.
