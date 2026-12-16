# @assistant-ui/appos-host

## Unreleased

- Reads appOS bundles: a `.wbn` signed in its own `integrity` and `signature` sections, named by its 64-digit build
  hash, which is how appOS signs apps now. A `.swbn` still loads. An older version takes such a bundle for an unsigned
  `.wbn` and refuses it.
- `update()` with `permissions.clipboard` no longer `"granted"` loads the app again, where it was, when its frame
  loaded able to read the clipboard: a frame keeps the `allow` it loaded with, so it could read on after the page took
  it back. An app still booting opens without it. `LoadedApp.recheckAllow()` does this for a `loadApp` frame.
- `spendLimit: 0` allows the app no AI spend: its calls fail with `over-limit`. It used to get the `5` default. A
  `spendLimit` that isn't a limit (negative, `NaN`, over `10000`) throws a `RangeError` from `embedApp` and `update`
  instead of quietly becoming `5`.
- An app's AI call that sets no `maxOutputTokens` is sent `maxOutputTokens: 4096`, cut to what its `spendLimit` has
  left: the output its hold counts, as inside appOS. It used to go out with none, so the service wrote the provider's
  default (128,000 tokens on current Claude models) and calls running at once could pass the limit many times over.
- `unstable_dbatBroker` takes `onAllowNeeded(needed)`: given, the page shows the broker's frame itself while it waits for
  a tap for storage access (its button now says "Allow"); without it the broker shows its bar at the foot of the page.
- Breaking: `onKeysChanged` is gone from `embedApp` and `loadApp`, with the `keys-changed` error and the takeover that
  erased a copy to accept new keys. No app's keys are pinned any more: a `did:web` or `did:plc` app runs when a key its
  document lists now signed it, so a publisher's new key is simply accepted, with the copy's data kept. A `did:key`
  app is its one key. Trust your page kept from before (with `pinnedKeys`) still opens; the extra fields are ignored.
- An app gets `unstable_dbat`'s broker only once the broker's page has loaded and answered: a broker frame that never
  loads isn't handed to apps (their token asks fail with `no-broker` instead of waiting on it).
- A `did:plc` app is signed by the one Ed25519 key `<did>#appos` in its document's `verificationMethod` (plc.directory
  writes no `assertionMethod`), as the spec says; without it the app is refused because the document has no Ed25519
  key at `#appos`. A `did:web` still lists its keys in `assertionMethod`.
- A copy runs no build below the `minimumBuild` its app's DID document sets on its `AppOSUpdates` entry, read from the
  publisher (never from your page): opening one below it fails with code `below-floor`, and a copy running when the
  floor rises stops until it gets a newer build.
- `unstable_dbatBroker({ host, clientId, redirectUri, onSignInRequired?, onReady? })` (experimental) and `embedApp`'s
  `unstable_dbat`: the person's appOS host's DBAT broker on your page, so each app you embed gets a token of its own
  from it (`appos.dbat.token()` in @assistant-ui/appos), which your page never holds. The page reads the host's
  `/.well-known/openid-configuration`, frames its broker once (hidden until it needs a tap, then a bar at the foot of
  the page), names your site to it by `clientId` (your client metadata document, on your origin, listing
  `redirectUri`), and tells each app where it is. When the host needs the person to sign in or to let your site open
  their apps, `onSignInRequired` asks you to show a button for `signIn()`, which goes to the host's page top-level.

## 0.0.49

- The sandbox opens apps only on their whole 52-character labels: a page on appos-host 0.0.47 or older no longer
  opens its apps until it updates.
- `copyOrigin(app, { parent?, sandbox?, salt? })`: the origin an app runs on in a frame of the page at `parent` (this
  page's by default), as `embedApp` puts it there, so a page or another shell that needs it stops computing the label
  itself. `app` as `embedApp`'s `src` names it: a signed app's DID, an unsigned bundle's URL, or `{ remote }` for an app
  from a URL. Only a signed app takes `salt`.
- `embedApp` with a `salt` now runs an unsigned bundle (.wbn) unsalted, on its URL's origin for this page, as the
  sandbox expects; it threw before.

## 0.0.48

- Every copy's label is now the whole SHA-256, 52 base32 characters instead of its first 26 (130 bits): a verifier
  accepts any chain, so two salted labels could be made to collide in about 2^65 hashes, and one app pass as another.
  **Every copy moves to a new origin, and its data comes along:** the new origin's boot page asks the old one once,
  which hands the app's IndexedDB, localStorage and private files only to that app's new origin. A copy's trust record
  is read from its old origin's until it has its own. `ownSandbox` reads 52-character labels.

- Offline reopening keeps working for a copy the page sent whole from a URL that can change (one the sandbox can't
  read), and after `stageApp({ apply: true })`: the page remembers the stored copy's hash for both, so an open without
  the network asks the sandbox for the build it holds instead of reading the URL by range.

## 0.0.47

- A salted copy's label is now two hashes, a chain from the page's origin and the app's key, then the app's id on that
  chain (identity.ts labelInChain), so the app can prove which app it is to a service it signs in to without naming
  your page: the sandbox answers `/__appos/proof` with `{ did, chain }` on a salted origin. **Salted copies move to new
  origins and start fresh there: data in a copy from before stays on its old origin.** Copies without a salt don't
  change.
- The app's frame gets `allow-popups-to-escape-sandbox` and `allow-storage-access-by-user-activation`, for a
  developer's sign-in popup and its frame's own cookie.

## 0.0.46

- The loader marks a host as read whole only when the sandbox couldn't read its URL while this page, online, then read
  the same build there itself; the mark lasts a week, a range read that works clears it, and it never keeps the copy
  the sandbox holds from opening offline. (0.0.45 set it on any error without a code, offline included, and then
  skipped that copy for good.)
- A bundle this page sent whole opens offline as the sandbox stored it (appos:open by its stored hash), not by range.

## 0.0.45

- `range: false` is gone from `loadApp`'s `bundle`: the loader already reads a bundle whole when the sandbox can't read
  its URL, and now remembers that host, so the next open reads it whole at once instead of by range first. A whole
  bundle from a URL of one build (`hash`) opens directly next time, as a ranged one does.

## 0.0.44

- `@assistant-ui/appos-host/loader`: `loadApp(iframe, options)`, the loader alone, for a page that is an app's whole
  shell and answers its requests itself (README, "Your own shell"). `embedApp` is now `loadApp` plus its answers, and
  behaves as before.
- `loadApp` takes a start `path`, a `hash` that pins a URL of one build (only it runs, and a new build's URL takes its
  place in this page's record), and `range: false` for a host the sandbox can't read: the page reads it whole, sends its
  bytes, and still opens it directly next time.
- The boot page's wait (`bootTimeoutMs`) counts only time the page is in view, and `bootTries` loads it again before it
  counts as not answering.

## 0.0.43

- An embed's hello answer names the app (the bundle's manifest name, else its title), for the SDK's sheets.
- Bundles are verified with Ed25519 keys only: a signature by an ECDSA P-256 key (`ecdsaP256SHA256PublicKey`), and a
  P-256 key in a DID document, are refused. No publisher signs with P-256.
- `LoadedBundle` (what `loadBundle` answers) drops `key`, which nothing read since the origin label came from the page's
  origin (0.0.14); `loadBundle` stays.
- `VerifiedIdentity` drops `offline`, `handle` and `sources`, which nothing read: a publisher that can't be reached is
  always a `publisher-unavailable` error (before, with a kept identity, an answer marked offline that every caller
  turned away), `handle` was never set, and `sources` was never read. An identity without `sources` is accepted.

## 0.0.42

- The embed sends the sandbox the build it means to run (`bundleHash` with `appos:open`): the sandbox opens its stored
  copy only when that copy is this build, so a copy an old build left in the app's own storage can't outlive an update
  or its key's revocation.
- What the embed keeps of a copy's trust (its keys, its highest release) comes from its own reading of the bundle it
  sent, never from what the app's frame answers. `stageBundle` likewise answers the release read from the bytes given.
- An embed's boot that a restart, a key revoke or an empty direct open starts again supersedes the one in flight: the
  older one stops at its next step instead of also setting the bundle and opening the frame.
- An embed answers the app's hello, so `appos.ready()`, `appos.liveFile()` and `appos.markSpace()` resolve as their
  docs say (no file, 0) instead of rejecting "unavailable"; the app can tell it runs on a site with `appos.onSite()`.
- The boot commands no longer carry `ack`: the sandbox always waits for `appos:loaded:reply`.

## 0.0.41

- An AI call that stops early (the app aborts, or the port closes) cancels a ReadableStream its service returned, so
  a service that doesn't watch its signal stops its model call too.
- The guide is the package's README, so npm shows it.

## 0.0.40

- A bundle's CBOR maps tell keys apart by their encoded bytes: two different array or map keys are no longer refused
  as duplicates, an array key holding a bigint is read (it threw a TypeError), and text keys that differ only by a
  leading byte order mark are two keys.

## 0.0.39

- An image's estimate is Anthropic's own: one token per 28x28-pixel patch (⌈width / 28⌉ × ⌈height / 28⌉), after
  the downscale to the model's tier (Claude 4.7 and later: 2,576 px long edge and 4,784 tokens; other models: 1,568
  and 1,568), as platform.claude.com's vision pages give it. 0.0.38's width × height / 750 under-counted small and
  thin images (an 8x2576 image: 28 tokens, not 92). A model the meter doesn't know is counted at the high tier.

## 0.0.38

- An image is estimated by its size (width times height over 750, which isn't Anthropic's formula: 0.0.39 corrects it), and
  only where the provider reads one: an inline image file part of a message, or a file item of a tool result's
  content. Anything else counts by its length, so text labeled as an image (type "image" in a tool result's JSON, or
  a file whose bytes aren't a PNG, JPEG, GIF or WebP) no longer gets past the limit when the app stops the call
  before its usage.

## 0.0.37

- A call's held estimate counts each image as at most 4,784 tokens (Anthropic's largest image), not by its base64
  length: since 0.0.36 one photo put a Haiku 5.5 call over the long-prompt threshold, held at 5x. A finish's reported
  usage still prices the call.

## 0.0.36

- A Haiku 5.5 call whose prompt (all its input tokens, cache reads and writes too) is over 100,000 tokens is priced at
  Anthropic's long-prompt rate: $0.50 in, $2.50 out, $0.05 cache reads, $0.625 cache writes per million tokens.

## 0.0.35

- A model the price table doesn't know (or an id in another form, such as Bedrock's) is held and charged at the
  dearest known rate on every field: since 0.0.34 that is Opus 4 and 4.1's $15/$75, where it stayed at $10/$50.

## 0.0.34

- An AI call that Anthropic's server-side fallback served is priced attempt by attempt, each at its own model, and
  reported at the model that answered: a fallback that took over mid-answer was priced as the model that declined,
  and the declined attempts Anthropic bills were left out.
- Cache reads are priced at each model's own rate: Fable 5.2 and Mythos 5.2 $0.20/MTok, Fable 5.1 and Mythos 5.1
  $0.25, Opus 5.5 $0.20, Sonnet 5.5 $0.10 (each was priced 2 to 4 times too high). Opus 4 and 4.1 are priced at
  $15/$75 (they were priced at $5/$25).

## 0.0.33

- An AI call's finish part carries the cost its limit is charged (providerMetadata.appos.costUsd): a call cut off
  upstream reported $0 though it was charged.

## 0.0.32

- The built-in permission dialog shows the app's name as appOS's own questions do: on one line, at most 40
  characters.

## 0.0.31

- Accepting a publisher's new keys (`onKeysChanged`) sticks again: 0.0.30 kept the old keys after the takeover, so the
  next visit asked again and each yes erased the app's data on that device.

## 0.0.30

- A running app can no longer answer in place of its boot page: the embed keeps the identity a boot answer names only
  when its own read of the DID confirms it, and a quick open names the keys that DID lists, so the service worker opens
  a stored build only if one of them signed it.
- With `did` set, a cached or early-read bundle signed as another DID is never opened, and `<AppOSApp>` reloads when
  `did` changes.

## 0.0.29

- The built-in permission dialog answers no to a question a newer one replaces, so the app's earlier request settles
  instead of waiting forever.

## 0.0.28

- The built-in permission dialog's 600 ms Allow delay starts over for each question: one that replaces another (a
  second capability's) no longer finds Allow already armed.

## 0.0.27

- `did` (EmbedOptions) pins the app: only a bundle signed as that DID runs, and another fails with `wrong-app`. It was a
  hint that a different bundle ignored.
- An embed forwards an app's AI calls and permission asks to the page above only when its own page is an appOS app's
  (on a sandbox origin). A site framed by another site serves them itself, as it does unframed.
- The built-in permission dialog's Allow takes a click only 600 ms after it shows, so a click meant for the app can't
  land on it.
- AI calls: a prompt's messages and parts keep only caching and replay options (cacheControl, thinking signatures,
  citations, compaction). A system message's `toolChanges` no longer adds tools the provider runs, nor can a part upload
  to a container, name a code-execution caller or an MCP server; custom parts (a server-side fallback) are dropped, and
  a file by URL or provider reference is refused (`bad-request`): files go inline.

## 0.0.26

- Embeds open an already verified `did:web` or `did:plc` build offline for up to seven days after a successful
  publisher check. They recheck after reconnecting and stop the app on confirmed key removal. A different build
  requires a live check. A `did:key` still works offline without a time limit.
- Read the signed startup boundary on new bundles. Lazy files can be fetched when the app requests them.

## 0.0.25

- A file of 4 MiB or more is read four 1 MiB chunks ahead of the one being sent, so a cold read of it takes a few round
  trips rather than one per MiB, and a Range request reads and checks its first chunk once (AUI-875). Every chunk is
  still checked before it is sent.
- `did` (EmbedOptions, optional): a hint of the signed bundle's DID. A cold embed that has it starts the app's boot
  page at once, beside the bundle read; a bundle whose DID differs ignores it. Without cached metadata or a hint, the
  page preconnects to the sandbox while the bundle's first bytes come.

## 0.0.24

- A copy keeps its own floor (AUI-874): its sandbox origin runs no build below the highest `appos.minimumBuild` (or
  build) stored there, and no other bundle under a build number that already ran there. Your page's record no longer
  gates builds, so a page that loses it, or sends an old one, can't roll the copy back. `appos.minimumBuild` in an
  app's manifest (1 up to its `appos.build`) lets a publisher roll a bad build back to it. `Trust.highest` gates
  nothing now; boot pages still answer with it for older pages, and it goes in a later release.

## 0.0.23

- `Trust` and `VerifiedIdentity` (types): the record `checkKeys` takes and the DID read it answers with, so a shell that
  frames the sandbox itself can type what it keeps for its copy (AUI-874).

## 0.0.22

- A salted copy's boot page gets the app's key, never the page's salt (AUI-874): HMAC-SHA-256 of the app's id, keyed by
  the salt. The app, on the same origin as its boot pages, could read the salt from a boot page's address before; the
  key tells it only how to compute its own label. **Salted copies move to new origins and start fresh there: data
  in a copy from before stays on its old origin.** Copies without a salt don't change.

## 0.0.21

- An embed's first open or load always carries its page's record of the copy (AUI-874): an early boot page that was
  ready before the record was read waits for it, an async `trustStore` too, rather than opening the copy as a first
  install (no pinned keys, no highest release).
- `checkKeys` and `KeysCheck`: the rule appOS and its embeds follow for an app whose DID may have dropped its keys,
  for other shells that frame the sandbox themselves (nomOS's do).

## 0.0.20

- A cold open of a signed bundle starts one ordinary GET. The host can start the sandbox as soon as the signed
  head checks out and keep reading files from the same response. Hosts can use standard HTTP compression.
  Version checks and reads that skip over unused files still use Range.

## 0.0.19

- Your page keeps what the sandbox checks its copy of a signed app against: the keys it pinned, when it last read the
  app's DID, and the highest release that ran. They go with every open and `stageApp` update and come back with each
  answer, kept in `localStorage` by the copy's origin, or in a `trustStore` (`{ get(copy), set(copy, record) }`) of
  your own (AUI-874). The app's own origin no longer holds them: the app writes everything stored there. A visitor's
  first open after the upgrade checks the app as on a first install.
- `stageApp` needs a higher build than the highest that ran in the copy.
- An app whose DID no longer lists the keys that signed it stops: it opens at once from what the sandbox keeps, and
  when the page's last read of the DID is over 10 minutes old it is read again alongside; if it no longer lists the
  keys, the frame boots again and the sandbox refuses the app and drops its copy. Offline, the app still opens.

## 0.0.18

- An AI call is charged for the model that answered, as the service's `response-metadata` names it, and at the dearest
  model's price when it names none: never at the app's hint (AUI-874). A service that wants its calls priced right
  yields `response-metadata` with `modelId`, as `aiGateway` passes on from the AI SDK.

## 0.0.17

- A running AI call holds its spend against the app's limit at the dearest model's price: the site's service picks
  the model, so an app's hint of a cheap one no longer lets more calls start at once (AUI-874).

## 0.0.16

### An app's AI spend and frame features stay within what the site gave it (AUI-874)

- The spend limit counts every call: a call stopped before it finishes is charged for its prompt and what it streamed,
  and calls running at once hold their prompt and output limit against it, so they can't all start under it.
- AI calls pass on only tools the app runs itself (no provider-run tools) and Anthropic's thinking, effort, caching
  and answer-shape options; other provider options are dropped.
- `destroy()` puts the frame's `allow` back as the site set it, so an app shown next in the same frame (as
  `<AppOSApp>` does when `src` changes) doesn't get the last app's features.

## 0.0.15

### A signed bundle at a URL opens faster (AUI-856)

- Cold, the first read of the bundle is 1 MiB, so a small app arrives in one round trip, and the sandbox is handed
  every byte after the head: it reads only the head again, never the app a second time.
- On a repeat visit, the embed remembers the app at that URL (localStorage, `appos:embed:v1:<url>`) and starts booting
  its sandbox while it checks the bundle's head; a build it already holds skips reading its small files.

## 0.0.14

### Every page gets its own copy of an app, and the whole protocol for it (AUI-856)

The sandbox trusts no page over another: appOS, any https site and any app's page get the same protocol. An app now
runs on an origin made for the page around it, a hash of the app's id and the page's origin (26 base32 characters), and
the sandbox checks that origin against the page's as the browser names it. Two pages never share a copy, same-site ones
included (two `localhost` ports, a site's subdomains), and a page can act only on its own. **Apps embedded before ran on
the app's own origin: they start fresh on the new one. Nothing moves.** Once appOS cuts over, the old origins stop
opening.

New, for a page's own copy:

- `salt` in `EmbedOptions`: a secret of the page (`keepSalt()` makes and keeps one). The app then runs on a hash of its
  id, the page's origin and the salt, a label that names neither to anyone without the salt. Off by default. Browsers
  still tell the app its ancestors' origins (`location.ancestorOrigins`, Chromium and WebKit): GUIDE.md, "Who may embed".
- `onKeysChanged`: the app's DID lists keys that never signed this copy; answering yes erases the copy and runs the new
  one (takeover).
- `erase()` on the embed's handle: erases this page's copy.
- `stageApp(src, { apply? })`: checks, or applies, an update to this page's copy while the app runs.
- `keepSalt(fresh?)`: the salt the sandbox keeps for this page's origin.
- `src: { remote, start? }`: an app served from a URL, as appOS adds one by its address.

A did:web app's DID document is now read in the browser, straight from its host, which must send
`Access-Control-Allow-Origin: *`: the sandbox's server no longer reads DID documents, so it never learns which app runs.

## 0.0.13

### `clipboard` is asked when the app asks, not before it loads (AUI-856)

An app that declares `"clipboard-read"` now asks for it in context (`appos.permissions.request("clipboard")`), and a
`"prompt"` (the default) reaches the built-in dialog or `onPermissionRequest` then: nothing is asked before the app
loads. Once granted, the app calls `appos.restart()` and the host loads its frame again, on the page it was on, with
`allow="clipboard-read"`. `"granted"` in `permissions` still puts it in the frame from the first load. `appos.restart()`
works for any embedded app.

## 0.0.12

### A bundle only the page may read opens from the sandbox's verified copy (AUI-865)

When the bundle's host lets only the page read it (its CORS doesn't admit the sandbox's origin), the page sends the
bundle whole, as before 0.0.11, but asks the sandbox first whether it holds that build: a later visit opens the copy
it verified and stored, instead of checking and storing the whole bundle again.

## 0.0.11

### A signed bundle at a URL loads by range, never downloaded or stored whole (AUI-865)

`<AppOSApp src>` and `embedApp` with a signed `.swbn` at an https URL now load it as appOS loads the apps their host
serves: the page reads the bundle's head and small files by HTTP Range requests, and the app's sandbox reads the rest
from the same URL, file by file, each checked against the bundle's signed file list. A 105 MB app no longer has to be
downloaded first, and no longer fails to store in WebKit. The bundle's host must answer Range requests and send
`Access-Control-Allow-Origin: *` (the sandbox's origin reads it too); GUIDE.md, "Serving a signed bundle". A host
without Range still works, slowly. Bytes, unsigned bundles, non-public URLs, bundles signed without a file list and
hosts whose CORS admits only the page load whole, as before.

## 0.0.10

### `clipboard`: reading the clipboard, for an app that declares it (AUI-856)

`permissions` takes `clipboard` beside `ai`, and `Capability` gains `"clipboard"`. An app whose manifest lists
`"clipboard-read"` in `appos.permissions` gets `allow="clipboard-read"` on its frame only once it's granted: `"prompt"`
(the default) asks the visitor before the app loads, since a frame's `allow` is set when it navigates. The browser asks
the visitor too.

## 0.0.9

### An app's apps run in its own sandbox, a local one too (AUI-844)

In an appOS app's own page, `<AppOSApp>` and `embedApp` default to the sandbox that page runs in, so an app hosting
apps in a local or test sandbox keeps them there rather than in the hosted one. An unsigned bundle may come over http
from a `*.localhost` name as well as `localhost` and `127.0.0.1`: in a local sandbox, that is an app's own origin.

## 0.0.8

### Apps can host apps (AUI-844)

`<AppOSApp>` and `embedApp` work in an appOS app's own page, at any depth. When the host page is itself framed, the
app runs on an origin of its own for that page (a hash of the app's id and the page's origin, so a deeper chain is
folded in one step at a time and spelled out nowhere), with its own storage, and its AI calls and
permission asks go up as the host page's own, to appOS or the site on top; the page's `permissions`, `services` and
`onPermissionRequest` answer none of them. The sandbox enforces both (sandbox/src/frame-policy.md). A site embedded in
another site is framed too, so its apps move to an origin of their own, with fresh storage. The sandbox now learns
the page around an app from that page's messages, not from `location.ancestorOrigins`, so embeds work in Firefox too,
and the app's frame has `referrerpolicy="no-referrer"`.

## 0.0.7

### Docs say who may embed as the sandbox enforces it (AUI-35)

Any https site, or http on `localhost` or `127.0.0.1`, may embed an app, in browsers that expose
`location.ancestorOrigins`; the GUIDE, the code comments and the messages now say so, and name this package. No change
in behavior.

## 0.0.6

### The host side of `@assistant-ui/appos` 0.0.5, under its own name (AUI-843)

`embedApp`, `loadBundle`, `aiGateway` and the host types (`.`), `<AppOSApp>` (`./react`), and `aiResponse`,
`aiErrorResponse` and `readErrorReports` (`./server`), as `@assistant-ui/appos` 0.0.5 had them. `@assistant-ui/appos`
is now the app side (its SDK and build tools); its changelog has this package's history until 0.0.5.
