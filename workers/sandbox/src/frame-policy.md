# Who may frame an app: the threat model

The sandbox is a public utility (AUI-856): there are no trusted shells. appOS, nomOS, any https site (or http on `localhost` or `127.0.0.1`) and any appOS app's page frame apps the same way, with the same protocol (`boot.ts`), for their own copy of the app. `frame-policy.ts` says which pages may frame apps; this note says what keeps each page to its own copy.

## Where an app runs

- **One rule**: on `labelIn(id, the origin of the page right around its frame)` (`workers/dashboard/src/lib/swbn/identity.ts`), base32 of SHA-256 of `[id, parent]` as JSON, all 52 characters (256 bits: every label is the whole hash, since AUI-941; at 26 characters, 130 bits, two chained labels could be made to collide in about 2^65 hashes, as a verifier accepts any chain). Or, when that page brings a secret salt, `labelInSalted(id, parent, salt)`: `labelInChain(id, chainOf(parent, key))`, where the key is HMAC-SHA-256 of `id` keyed by the salt (`copyKey`), the chain is SHA-256 of `["appos:chain", parent, key]` and the label hashes `["appos:chained", chain, id]`. appOS brings one (`workers/dashboard/src/lib/origins.ts`); any site may (`@assistant-ui/appos-host`'s `salt`).
- **The proof** (AUI-917): on a salted origin the sandbox answers `/__appos/proof` with `{ did, chain }`, and anyone can check it against the app's origin without learning the page (`provesOrigin`). That is how an app proves which app it is to a service it signs in to (`examples/sign-in`).
- The page around it may be the top page or itself framed; it may be an app, whose own origin is such a label, so a chain of apps is folded in one step at a time and spelled out nowhere.
- That origin holds that page's copy of the app: its IndexedDB, cookies, caches and service worker, which start empty. Two pages never share one, same-site pages included (two `localhost` ports, two subdomains of a site), and browsers also partition it by the top-level site.
- **Old labels** (an app's own, `labelForId` or `labelForUrl`, appOS's old salted one, salted labels from before AUI-874, which hashed the salt itself, and from before AUI-917, which hashed the id, the parent and the key in one step) open nowhere since their cuts. Nothing moved from them: apps start fresh on their new labels, and appOS places an install still on one there before it boots (`bootTarget` in `workers/dashboard/src/lib/origins.ts`). A label of 26 characters (the first half of today's, before AUI-941) opens nowhere either, but its data moves: the new origin's boot page frames `/__appos/move.html` on the old one once, which hands the app's IndexedDB, localStorage and private files only to the origin its own records say the app runs on now (`move.ts`).

## What the checks are

- **Boot** (`boot.ts`): says `appos:ready` to whatever frames it, with nothing in it. The parent's first message names the parent (`event.origin`, set by the browser), and `window.parent === window.top` says whether it is the top page; it reads nothing else above it, never `document.referrer` or `location.ancestorOrigins`. A bundle signed as `id` (or an unsigned one's URL) runs only if this origin's label is `labelIn(id, parent)`, or `labelInChain(id, chainOf(parent, key))` with the app's key in the boot page's fragment; every other check (signatures, `appos.did`, keys, releases) then runs as on the app's own label. The same check gates every message: open, load, update (`appos:stage`), erase (the parent names the app, and the label must be its for this parent), and an app from a URL (`labelIn(url, parent)`, never salted: the sandbox's proxy checks it too). On success it records the parent (and, salted, the app it bound the origin to), and names its frame with a random token kept in the origin's sessionStorage, and the parent's origin.
- **The salt** never reaches an app's origin (AUI-874): a boot page's fragment carries the app's key from it, which the app can read (it runs on the same origin as its boot pages, and can read a sibling boot frame's address before the boot page clears it). The key only tells the app how to compute its own label, which it knows; it can't get the salt back, or another app's key, and it opens nothing for another page, whose origin goes into the label. The keep origin (`appos-keep`) keeps each page's salt by that page's origin, for a page that loses its own; a page gets back only its own.
- **Service worker** (`sw.ts`): serves the stored app only if the recorded parent hashes, with the app's id, to the origin's label, or the boot page bound this salted origin to that id. A record the app itself changes serves nothing, or only its own copy. A parent's quick open (`/__appos/open`, no boot page) names the build it expects, and opens only if the build served is that one, by its signed list.
- **The app's identity** (its DID's keys as last read, and when) comes from the parent with every open, load and update (`trust`, boot.ts), since the app can write its own origin's storage. appOS keeps it with the app (`InstalledApp.trust`). A parent that sends none gets every bundle checked as on a first install.
- **Offline opens** of a verified `did:web` or `did:plc` copy require a successful publisher check within seven days. The parent and the sandbox enforce their own deadlines. Either can require a live check. A new build always needs one. A confirmed key removal clears the executable copy, preserving user data and the build floor. A `did:key` has no remote key list.
- **Which builds may run** is the origin's own record (boot.ts checkRan; release.ts RanBuilds says what it keeps). The parent is not trusted with it, the app is: no record, or an old one, rolls nothing back. Erasing the copy resets it.
- **Erase** takes the origin whole, the sandbox's records and service worker too (`erase.ts`, with the server's `Clear-Site-Data`), and says what it couldn't.
- **The page's agent** (`inject.ts`), first in every document the service worker serves: the page runs only in the frame its boot page named with the token, or where the recorded parent framed it directly (a shell's quick open: `location.ancestorOrigins[0]` is that parent, in Chromium and WebKit; Firefox has none and boots the long way). In any other frame it stops before the app's scripts and tells its parent only `appos:empty`. As the top page (someone opened the app's address) it runs with no shell, and frames no apps (`frame-policy.ts`).

## What a page can do

- Open and load a signed bundle, or an unsigned one from its own origin, in its own copy; check and apply updates; erase its copy; run an app from a URL in it. It sees that copy's capability calls, console output and what it renders.
- Pick the bundle: it may run another app's signed bundle in its copy, which is that app's code on an origin only this page uses.

## What it can't do

- **Reach another page's copy.** The label is bound to the page's origin as the browser names it: a page on another origin, same-site or not, is refused at boot, can't erase it, and the app's pages stop under it.
- **Reach a salted copy without the salt** (or the app's key from it), or with either from another origin.
- **Read or write the app's storage, or the other way round.** They are different origins.
- **Answer a nested app's asks.** `appos-host` in a framed page never uses its own `permissions`, `services` or `onPermissionRequest`: B's `appos:permission` and `appos:ai` go up as A's own to A's parent, and on up to appOS, which asks the person in its own UI and meters the spend against A's limit. A hosting app that skips appos-host and answers B itself can only hand B what it has itself, which it could use directly anyway.

## An app's own frames

An app's page may frame its own pages: a plain `<iframe src="/page.html">` on the app's own origin, from its own verified bundle. There is no API for it and no runtime in it. `<AppOSApp>` stays the way to host another app.

- **The check** (`inject.ts`, before anything else in a framed page): `window.parent.location.origin === location.origin`. The browser lets a page read its parent's origin only when it is the same origin, so nothing an outer page writes (the URL, the frame's name, a message) can pass it. The agent never reads the ancestors' list for it.
- **Why it's safe.** The parent is a page that is already running on this origin, which only this app's verified bundle serves, where appOS put it. The inner page is the same app on the same storage: it gets nothing it didn't have. A page some other origin frames still stops, at any depth, so an app between the two (A → X → A) is refused as before.
- **The inner page has no shell.** The agent does nothing in it: no logs, path or keys go up, nothing from above is acted on, and it is no entry in appOS (no window, no file, no permissions of its own). Only the app's top page talks to appOS: an `appos.*` call from the inner page goes to its parent, the app's own page, and no further, so it gets no answer unless that page chooses to answer it. An app that needs a capability in an inner frame calls it from its top page and passes the result down, as it would between any two of its own windows.
- **The boot page is not part of this.** `/__appos/boot.html` framed by the app's own page names an app's origin as its parent: the app would have to be on `labelIn(id, its own origin)`, and this isn't it. So an app's page can't act as a shell or an embedder for its own origin: no load, update or erase of its own copy.

## The companion origin

`<label>-companion.<suffix>` beside an app's `<label>.<suffix>` (`config.ts`) is for code the app runs but doesn't trust, such as an editor's extensions. Its label has a hyphen, so it is never an app's origin, and frame-policy.ts never runs there.

- **What it serves:** the app's own bundle, read-only, and nothing else. The app's page (the agent's responder, `inject.ts`) hands the bundle to a companion frame that is its own direct child and whose origin the browser names as the companion's; the companion checks the signature and hash again before storing it (`companion.ts`). An app whose manifest names no page in `appos.companion` hands over nothing.
- **What it trusts:** nothing it stores. Untrusted code runs there, so its service worker serves only bytes that hash to what the app's page vouched for in this session (held in the worker's memory, asked again from the app's page after a restart), and opens only the pages in `appos.companion`, each navigation let through once by `companion.ts`, which runs only as a direct child of the app's origin (`event.origin` and `window.parent`).
- **What it can reach:** its own storage, and the messages its app's page chooses to answer. It has no shell: the sandbox serves no boot page there (`worker.ts`), and one would match no app's label anyway; no agent, no `appos.*`. It can't read the app's storage (another origin), and it can't frame the app's pages (they stop: their parent is another origin). The shell and every embedder act only on messages from the frame they made (`event.source`), so a companion frame posting to the top page is ignored.
- **What can frame it:** its app only. Under any other parent the companion page waits for an answer that never comes, since it posts to and listens for the app's origin alone.
- **Only for a bundle served from a URL:** a signed app installed whole (sent as bytes, as a `.swbn` dropped on appOS is: `appos:load`, `appos:stage`) keeps no file the companion can read, so `/__appos/companion` answers 404 and its companion pages show "Could not load". Serve the bundle from a URL (`appos:load-range`) for an app with `appos.companion`.
- **Erasing the app erases it:** the boot page frames it and answers its hello with an erase. That is all the boot page's CSP lets it frame (`worker.ts`).

## What an app can learn about the pages around it

- **Its direct parent's origin**: every message from the parent carries it.
- **Every ancestor's origin, from the browser**: Chromium and WebKit list them all in `location.ancestorOrigins`, with a salt and with every frame's `referrerpolicy="no-referrer"` (checked in Chromium 156 and WebKit 26, AUI-856). That policy only empties `document.referrer`, which for an app's page is its own boot page anyway. Firefox has no `ancestorOrigins`. So a salt hides the parent from the label, not from the app's code in Chromium or WebKit.
- **Who those ancestors are**: a salted parent's origin names nothing without its salt; an unsalted one is computable by anyone who knows the app and the page.
- Also what any frame sees: its size, focus and timing.

## What appOS's sandbox server learns

The label, in the host name of every request for the sandbox's own files (boot page, service worker, assets), and the client's IP. The boot page reads DID documents from their publisher in the browser (a did:web host must send `Access-Control-Allow-Origin: *`), and a bundle at a URL from its own host; a bundle sent as bytes never reaches the server. With a salt, the label names neither the app nor the page. An app from a URL (never salted) is read from its own server in the browser (it must send `Access-Control-Allow-Origin: *`); its label, without a salt, names it to anyone who knows its URL and the page.

## Known limits

- An app's own Content-Security-Policy can't keep the agent from running: each policy header the page sends gets the agent's per-response nonce where scripts are checked (inject.ts withAgent), and a <meta> policy comes after the agent. A page whose agent didn't run anyway is one the SDK talks to no parent from (parent-origin.ts); an app that posts to its parent itself, with an older SDK, gets no such check.
- A page of an app that isn't HTML or XHTML (an SVG document with a script) gets no agent, so it runs wherever it is framed, and the app's own pages inside it then run too. It is still only the app's signed code on the copy that parent may open anyway; it never takes anything from the pages around it.
- appOS's prompt names the app the person opened (A), not B: B's calls are A's. Asking about B by name needs appOS to know the chain; not built.
- At the cut, every copy on an old label is left behind unopened: apps that keep their data only in the browser start empty.
- The frame token stays in the frame's name for the app's own reloads and links, so a page the app sends its own frame to, on another origin, could read it. Using it still takes an app that frames this app's page in the same tab.
- Voice, connections and backends aren't passed up: a nested app gets "unavailable" for them, as on a website.
- An app's own Content-Security-Policy, if it sets one, must allow the sandbox origins in `frame-src` for it to host apps. Bundles have none by default (appOS's own apps set one without `frame-src`: apps/static-app.vite.ts), and the sandbox's `frame-ancestors` already allows https pages.
