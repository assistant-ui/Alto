# @alto-os/shell

Versions up to 0.0.10 were published as `@alto-os/host`. Those below 0.0.1 (0.0.51 and down) were published as
`@assistant-ui/appos-host`, and spoke the names of their time: `<AppOSApp>`, `appos:` messages, `x-appos-*` headers and
`/__appos/` paths. Their entries below use Alto's names for the same things. 0.0.1 still had `<AppOSApp>`
(`AppOSAppProps`) and the `appos:` messages, `x-appos-*` headers and `/__appos/` paths; 0.0.2 renamed them.

## 0.0.31

- Nothing changes in what this package exports. It marks the commit that a host takes its host kit from: kit 110. With it, an
  agent session hears a connection's events again right after its host restarted, at the pace the connection asks for
  (`nextPollMs`). Before, the second look came up to 30 seconds late.

## 0.0.30

- Nothing changes in what this package exports. It marks the commit that a host takes its host kit from: kit 109, whose types
  no longer have `hosted` in `SessionCore.create` and `view`. It is for Alto's cloud alone: a host that set it kept its own
  agent out for two hours.

## 0.0.29

- Nothing changes in what this package exports. It marks the commit that a host takes its host kit from: kit 109.
  With it, an agent session has one agent. `SessionCore.cliGrant` answers `{ error: "has-agent", message }` while another is
  there (answer it with 409), and `platformAgentConsent` takes `replaces`, the agent that the person agreed to replace.
  `MAX_SESSION_AGENTS` is gone. Sessions that have several agents keep them.

## 0.0.28

- Nothing changes in what this package exports. It marks the commit that a host takes its host kit from: kit 108.
  With it, many people can open a large file at the same time: pages of one file share the bytes of its state, a page that finds
  no room waits its turn, and one that takes nothing for 60 seconds is ended. For that, give `bridgeSocket` a socket with the new,
  optional `sendPart`. Without it each page's message is made whole, as before, and a page that takes nothing is
  ended only after 8 minutes.

## 0.0.27

- Nothing changes in what this package exports. It marks the commit that a host takes its host kit from: kit 107.
  Kit 105 and 106: a session can record what the person was told the app of the file that started it may do: read the
  conversation (`conversation`), write to the agent (`writes`). Both are optional, and a host needs no change. With
  `conversation`, an agent can't open that file in the session itself; the person adds it back.
  Kit 107: `bridgeSocket` tells a page how large a big state is before sending it, so that a page on a slow line waits for it.

## 0.0.26

- `readErrorReports` no longer gives `sidebar`, which 0.0.25 added: only Alto's own reports have it, and no site gets those.
- It marks the commit that a host takes its host kit from: kit 104. `durableSql` checks each statement on its own, also when
  turning a value into text runs SQL of its own.

## 0.0.25

- `readErrorReports` keeps `sidebar` in a report of Alto's own sidebar: the section that failed, one of a fixed list of words.
  Nothing else changes in this package.
- It marks the commit that a host takes its host kit from: kit 103. `writeTurns(db).end()` commits what is open, for a
  checkpoint. `durableStorage(db, turns, { cache: true })` keeps the last 1,000 prepared statements. A new file can get the
  name its app suggests. Since kit 102 a sign-in counts only with the OAuth client it was made with.

## 0.0.24

- Nothing changes in this package. It marks the commit that a host takes its host kit from: kit 101, with which a host takes a
  page's live connection to a file.

## 0.0.23

- Nothing changes in this package. It marks the commit that a host takes its host kit from.

## 0.0.22

- Experimental: a page with `unstable_dbatBroker` also hears that the person took your site's access back while it is open
  (`onSignInRequired`), and, once apps get tokens again, `onReady`: hide your button then. The host does this: no update is
  needed.

## 0.0.21

- Experimental: `unstable_dbatBroker` calls `onSignInRequired` also when the person's sign-in ends while your page is open, as
  an app there asks for its next token. Before, only the app heard it. The host does this: no update is needed.
- A `did:plc` app's signing key is read only at `<did>#alto` in its DID document. `<did>#appos`, its name before December 18,
  2026, no longer counts: a publisher whose PLC log sets only that adds `verificationMethods.alto`.
- Experimental: when a tool your site offers an app (`unstable_tools`) listens to its `signal`, what the listener reaches is
  let go as the call ends. Before, it stayed in memory until the app's page went, for every call. So the `signal` of a call
  that has ended no longer aborts when the app's page goes.
- App screens (experimental): an entry to view that no app here has a screen for, or any entry whose screen can't be opened,
  now tells the app that shows it, which can draw its own view. Before, "Nothing here opens this yet." or "Can't open this screen."
  stayed in its place.

## 0.0.20

- Nothing changes in this package. It marks the commit that a host takes its host kit from.

## 0.0.19

- App screens (experimental): a message on a screen's line is said whole, also beside a long name.

## 0.0.18

- App screens (experimental): a press that only unlocked a screen, or that didn't count because the screen had just moved or
  wasn't all in sight, is now said on the screen's line. So is an answer Alto can't use. Before, such a press looked as if it had worked.
- App screens: your host can open an app's `respond` and `edit` screens unlocked with `unlocked`, so that the first press
  reaches the app. Only for an app whose calls your host keeps to a viewer's, and whose answers you act on by yourself.
- Embedded pages, file errors and app screens now hide with the panel that contains them, even if they finish loading
  after it closes. Reopening the panel shows the same content.
- With `unstable_network: "none"`, an app opens each time someone comes back to your site, and `erase()` works then too.
  In Chrome, each visit after a minute away, or after the browser was started again, ended in `no-sandbox` after 15
  seconds, until the site's data was cleared. A later visit that can't check the browser, offline for example, now gets
  `network-not-checked`. And an app can no longer reach other servers through a service worker that it registers itself.
  All of this is in Alto's sandbox and needs no new version.
- With `unstable_network: "none"`, an app no longer opens empty now and then, as if everything the person did in it was gone.
  When the browser was slow to say that no other copy was open, the app got the storage of a second copy, and the next visit
  had the old data again. That happened on a busy device, for example right after the browser was started, and each time in a
  page that Chrome had loaded ahead (prerendering). What someone did in such an empty app stays in the second copy's storage.
  It can still happen when a page loaded ahead replaces one that has the app open and is busy for over 0.2 seconds as it goes.
- In Chrome, an app no longer stays on "Waiting for app…" for good after the browser's Back. That happened when your page
  added a step to its history, as a change of route does, while the app was opening there for the first time. Chrome still
  takes the frame back to the page from before the app, but now the app opens in it again. It starts over, so what someone
  typed in it and didn't save is gone. This is in Alto's sandbox and needs no new version.

## 0.0.17

Nothing in this package changed. This version is for hosts that build their parts from the commit a version came from: there,
a file can now sign in to several accounts of one provider.

## 0.0.16

What changes:

1. Highly experimental, and may break in any release: a page that is a shell of its own (`loadApp`) can show one app's page
   inside another, as Alto does (`alto.embed`), with `unstable_serveEmbeds` from the new `@alto-os/shell/embeds`.
   `unstable_dataSlot` from the new `@alto-os/shell/screens` shows an app's entry in the screen another app has for it. The
   [guide](https://alto-os.com/docs/shell-loader) says what your page has to enforce. Both bring their own styles.
2. Experimental: open an app at one of its pages with `path`.

Everything else that changed:

- Alto now signs apps with `alto-bundle-integrity` where it had `appos-bundle-integrity`. To load an app signed since, you need
  at least `@alto-os/host` 0.0.5.
- When an app has used its `spendLimit` up, the message of `over-limit` says that limits reset at midnight UTC. It said "for
  today", which is another time for most people. It says so too when a request could take the app over the limit and the
  app has spent something today.
- Experimental. Open a page with `path` in `<AltoApp>` or `embedApp`. Changing the path opens a new frame.
  On invalid options, the React component answers no to its open permission prompt and reports the error through `onError`.
- On every page, a tool replaced during input validation no longer runs. Removing a tool signals
  unfinished calls to stop. Replacing a tool after it starts still lets it return its result.

## 0.0.15

What changes:

1. Experimental: hand an app JSON with `data`, follow the height of its content with `onHeight`, and hear its answers with
   `onAnswer`, in `<AltoApp>` and `embedApp`. The app needs `@alto-os/sdk` 0.0.18.
2. `<AltoApp>` shows an app at its first paint. In Chrome and Firefox it came 1.5 s after the app's page had loaded.
3. An app's AI calls end when its page goes away, instead of running on at your site's cost.

Everything that changed:

- Experimental. `<AltoApp>` and `embedApp` take `onAnswer(data)` for JSON the app sends with `alto.answer` after
  a click, tap or key in its frame. Changing the callback keeps the app running.
- Experimental. `<AltoApp>` and `embedApp` take `data` (up to 64 KB of JSON) and `onHeight`. Change the data without
  reloading the app and follow the height of its content.
- When one app embeds another, the outer app asks its shell to open the inner app's links. Pages such as GitHub
  and sign-in pages could fail to open in a popup that inherited the outer app's sandbox. If the shell refuses
  a link, the inner app hears so; it was told that the link had opened.
- `openExternal` in `loadApp` may also return a promise: of nothing when the link opened, or of `{ error, message }` when it
  was refused.
- Erasing an app's copy counts its 20 seconds only while your page is in view. On a phone that went to another app
  meanwhile, a slow erase was said to have failed.
- `<AltoApp>` shows an app at its first paint, also while an image in it still loads. In Chrome and Firefox every app came
  1.5 s after its page had loaded, with "Loading…" standing there meanwhile. In Firefox, as in Safari, the first paint is
  the first text or image: an app that draws on a canvas alone still comes 1.5 s after its load.
- With a frame that your site hides until `onLoad` (`visibility: hidden`, `opacity: 0`, `display: none`), `onLoad` comes when
  the app's page has loaded, or sooner, once it has text or an image. It came 1.5 s after the load in Chrome and Firefox,
  and in Safari with `display: none`. An app that draws only after its load can still be empty then; `alto.delayShow()`
  holds it back, as before.
- An `<AltoApp>` in a box that your site hides with `visibility: hidden` is hidden with it, also once its app is there. The
  app showed through.
- An app read whole from a URL (its host can't be read by range) is checked file by file before it runs: a cut or
  damaged download is read once more, past the browser's cache, and then says so (`fetch-failed`) instead of opening.
- `unstable_dbatBroker` takes `shows(frame)`: say `"viewer"` for a frame of your page that only shows a file, `null` for an
  app's own frame. The token of a frame that only shows then says so, and the host runs its calls as a viewer's at most.
  With `shows`, the host gives a frame a token only while that frame is on your page. It takes a sandbox whose script
  says `secrets` in its hello, as Alto's does: a page of an app loaded before it did is loaded once more by itself, and
  in a sandbox that never says it (`sandbox`, another deployment's) an app gets no token from such a host.
  On a host from before this, `shows` has no effect: every frame gets a full token, as today, and none is loaded again.
- When the app's page goes away by itself (a link to the app's next page, `location.href`, `location.reload()`), its AI
  calls end: the `signal` your `services.ai` gets aborts, as when the app restarts or you destroy the embed. Such a call
  ran to its end, at your site's cost, with nobody left to read the answer.
- They end too when the page gives way to a document that is no page of the app's: its own PDF, picture or text file,
  or an address the frame doesn't load, about ten seconds after that loaded. And for an app shown inside another app: the call went up to the page above,
  where nothing ended it when the inner page went or you destroyed the embed.

## 0.0.14

- With `unstable_network: "none"`, an app whose publisher withdrew its key is refused in an embed that is already open too,
  and `onError` gets `"identity"`. The page had to be reloaded for that. It counts for every copy your site has of the app.
- If the URL serves another app by the time such an embed starts over, `onVerified` names that app, and it opens at an address
  of its own. It didn't open.

## 0.0.13

- `<AltoApp>` has a **Try again** button when the app couldn't load. It opens the app anew.
- When the page's own Content-Security-Policy blocks the sandbox, `onError` gets `"no-sandbox"` at once, and its message
  names what to add to `frame-src`. It came after 15 seconds and named no reason.
- Experimental: `unstable_network: "none"` keeps the app from every server but its own address. Chrome 159 and later hold
  it to that; in a browser that can't, the app doesn't open and `onError` gets `"network-not-limited"`.

## 0.0.12

- Where the browser gives the app's frame no storage (third-party cookies blocked, in a browser that keeps nothing of
  its own for such a frame), `onError` gets `"storage-blocked"`, and its message says how to allow it.
  `<AltoApp>` shows that message. It was `"sandbox"` with the browser's own sentence, or a note about service workers.
- Experimental: a site can offer the app it embeds its own data and actions, with `services.unstable_tools`. Each is made
  with `unstable_tool`: a zod (or other Standard Schema) `inputSchema` and `outputSchema`, `needsPress` for one that takes
  the person's press in the app, and `execute`, whose `shown` holds the ids this app was shown. `unstable_ToolError` tells
  the app why not. An app reaches only what is named there.
- An app that starts while its tab is out of sight, or while the device sleeps, gets its full time to answer once it is in view
  again, before `onError` says `"no-sandbox"`.
- Brokers for two hosts (`unstable_dbatBroker`) each have a frame name of their own, also when the second is made before
  the first one's host has answered. Both were `dbat` then, so apps reached only the one whose host answered first: token
  asks to the other failed after two minutes.
- An app's `spendLimit` also holds where a visitor's `localStorage` for your site is full: what the page couldn't store
  still counts while it is open. It didn't, so the app could spend past the limit for as long as the page stayed open.
  The page stores it once there is room again, on top of what another tab stored meanwhile. A custom `spendStore` says
  that it couldn't keep a value by throwing from `set`, and each store has its own count of what it couldn't keep.

## 0.0.11

- The package is `@alto-os/shell`; it was `@alto-os/host`. The exports, the entry points and what a page has stored are
  the same: install it and change the name in your imports.
- AI spending limits count an answer's length by the same rule as Alto.

## 0.0.10

- An app that starts over and over stops after four tries, and `onError` gets `"not-kept"` where the browser doesn't
  keep the app's files (some private windows do that), or `"not-opened"` for any other reason. It went on for ever.

## 0.0.9

- An embed in a page Alto's sandbox can't run in says so at once: `onError` gets `"no-sandbox"`, naming the page's address
  and the ones that work (https, or `http://localhost` and `http://127.0.0.1` for development). It stayed blank for 15
  seconds or more, then asked you to check the sandbox. `keepSalt()` and `stageApp()` reject the same way. With a
  `sandbox` of your own nothing changes.
- The README starts with an embed you can run.

## 0.0.8

- `alto.ready()` in an embedded app gives the bundle's own `version` and `build`, on a first open, a cached one and after
  an update is applied. It always gave "0", which is now only for an app that names no version. An app that ran under
  0.0.7 or older hears of an upgrade from "0" once. `EmbeddedApp` has the same as `release`, for a page that answers
  `alto:hello` itself (`loadApp`).
- `over-limit` says which it is: the app used its `spendLimit` up, or this request could take it over. Both said that
  the limit was reached, also on a first request. The code and the check are the same.
- A host that answers no bundle, or half of one, counts as out of reach: the app opens the copy the sandbox kept.
- A picture sent as plain base64 is taken again.
- Claude Opus 5.6 and Sonnet 5.6 have their own prices in the spend limit; they were counted at those of Opus 5 and
  Sonnet 5.
- A link with a name or password in front of its host doesn't open.
- Error reports (`forwardErrors`, `readErrorReports`) keep less of an address in a message: its host and a build file's
  path, but no other path, no name or password, and nothing from a query or fragment on, the words after it included.
  Logs grouped by message change.

## 0.0.7

- An app whose download fails while the sandbox no longer holds its copy is read from its URL once more, and runs when
  that works. It failed with "This is not an app bundle.", because the page sent the sandbox an empty one.
- A bundle that can't be read fails as `fetch-failed` and says why: no network, no answer, a download that broke off, or
  an empty answer. Without an answer the code was `error`, with the browser's own words.
- An app's name no longer hides characters that draw nothing, and more letters that look like Alto's are known.

## 0.0.6

- The permission question names the app with its DID in mind: a name that reads as Alto's own ("Alto Security", "AIto")
  shows as "… (not by Alto)", unless the app is one of Alto's.
- An AI call that ends before its usage is known (stopped, or cut off) counts what it wrote and what it may have written
  unseen, while it could have been thinking or held a tool's input back, but never more than was held for it. It counted
  only the text that had come, so an app could go past the limit you set. Such calls can cost an app more of its limit.
- `copyId({ remote })` refuses an address on `alto-os.com`, `alto.town` or `accounts.assistant-ui.com` (`"bad-url"`), as it
  did other Alto addresses. A signed bundle served from one of them is unchanged.

## 0.0.5

- The embed's records in the page's localStorage are kept under `alto:embed:v1:` (were `appos:embed:v1:`, and
  `appos:embed:v1:unread:` for hosts the sandbox couldn't read). A record under the old name is still read, and moves to
  the new one when it is next written, so an embed seen by 0.0.4 or older doesn't boot cold.
- Breaking for pages that pass `salt`: a salted copy's origin label hashes the tags `apps:copy-key`, `apps:chain` and
  `apps:chained` (were `appos:copy-key`, `appos:chain`, `appos:chained`), so each salted copy moves to a new origin and
  starts there with no data: this package doesn't carry a copy's data across. Copies made by 0.0.4 or older keep
  opening, and their `/__alto/proof` keeps checking out, until Mar 15, 2027. Pages without `salt` are unchanged.

## 0.0.4

- `alto:load-range` no longer sends pre-seeded `seed` byte slices from the host. The host reads only the bundle's head,
  manifest, name, and icon; the sandbox streams the full compressed bundle to EOF in its Service Worker.

## 0.0.3

- A salted copy's key goes to the boot page in its message (`key` on `alto:load`, `alto:open`, `alto:load-range`,
  `alto:prepare`, `alto:stage` and `alto:erase`), no longer in the boot URL's fragment, which Alto's sandbox stopped
  reading (its BOOT_VERSION 3). A host on 0.0.2 can't open, update or erase a salted copy on current Alto: update.
- A boot page from before that, which an origin's service worker serves from its cache once after the change, refuses
  the key; the app's frame and the hidden frames that stage and erase copies now open it once more, on the page the
  worker fetched meanwhile, instead of failing.
- A `did:plc` app's signing key is the Ed25519 key at `<did>#alto` in its DID document, set with
  `verificationMethods.alto` in a PLC operation. `<did>#appos`, its name before the Alto rename, is still read, so
  apps whose PLC log sets only that keep loading.

## 0.0.2

- Breaking: `<AppOSApp>` (`./react`) is `<AltoApp>`, with `AltoAppProps` (was `AppOSAppProps`), with no alias.
- Speaks Alto's wire names: `alto:` messages, `x-alto-*` headers and `/__alto/` paths, replacing `appos:`,
  `x-appos-*` and `/__appos/`. Every app built before this (on 0.0.1 or on `@assistant-ui/appos`) and every host on 0.0.1 stops talking to
  current Alto; rebuild on 0.0.2. This supersedes 0.0.1's note that older builds still load. Salted app
  origins (and the browser storage on them) are unchanged.

## 0.0.1

- Renamed from `@assistant-ui/appos-host` (last 0.0.51), versions starting again at 0.0.1: `npm i @alto-os/host` and
  import from `@alto-os/host` (`/react`, `/server`, `/loader`).

## 0.0.51

- Breaking: a `.swbn` (Chrome's integrity block in front of a `.wbn`) no longer loads, by URL or as bytes. A signed
  bundle is a `.wbn` signed in its own sections, whatever the size of its files: a big file is read whole, once,
  then answered by range from there. Sign it again with `alto sign`.

## 0.0.50

- Reads Alto bundles: a `.wbn` signed in its own `integrity` and `signature` sections, named by its 64-digit build
  hash, which is how Alto signs apps now. A `.swbn` still loads. An older version takes such a bundle for an unsigned
  `.wbn` and refuses it.
- `update()` with `permissions.clipboard` no longer `"granted"` loads the app again, where it was, when its frame
  loaded able to read the clipboard: a frame keeps the `allow` it loaded with, so it could read on after the page took
  it back. An app still booting opens without it. `LoadedApp.recheckAllow()` does this for a `loadApp` frame.
- `spendLimit: 0` allows the app no AI spend: its calls fail with `over-limit`. It used to get the `5` default. A
  `spendLimit` that isn't a limit (negative, `NaN`, over `10000`) throws a `RangeError` from `embedApp` and `update`
  instead of quietly becoming `5`.
- An app's AI call that sets no `maxOutputTokens` is sent `maxOutputTokens: 4096`, cut to what its `spendLimit` has
  left: the output its hold counts, as inside Alto. It used to go out with none, so the service wrote the provider's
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
  `unstable_dbat`: the person's Alto host's DBAT broker on your page, so each app you embed gets a token of its own
  from it (`alto.dbat.token()` in @alto-os/sdk), which your page never holds. The page reads the host's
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
  your page: the sandbox answers `/__alto/proof` with `{ did, chain }` on a salted origin. **Salted copies move to new
  origins and start fresh there: data in a copy from before stays on its old origin.** Copies without a salt don't
  change.
- The app's frame gets `allow-popups-to-escape-sandbox` and `allow-storage-access-by-user-activation`, for a
  developer's sign-in popup and its frame's own cookie.

## 0.0.46

- The loader marks a host as read whole only when the sandbox couldn't read its URL while this page, online, then read
  the same build there itself; the mark lasts a week, a range read that works clears it, and it never keeps the copy
  the sandbox holds from opening offline. (0.0.45 set it on any error without a code, offline included, and then
  skipped that copy for good.)
- A bundle this page sent whole opens offline as the sandbox stored it (alto:open by its stored hash), not by range.

## 0.0.45

- `range: false` is gone from `loadApp`'s `bundle`: the loader already reads a bundle whole when the sandbox can't read
  its URL, and now remembers that host, so the next open reads it whole at once instead of by range first. A whole
  bundle from a URL of one build (`hash`) opens directly next time, as a ranged one does.

## 0.0.44

- `@alto-os/host/loader`: `loadApp(iframe, options)`, the loader alone, for a page that is an app's whole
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

- The embed sends the sandbox the build it means to run (`bundleHash` with `alto:open`): the sandbox opens its stored
  copy only when that copy is this build, so a copy an old build left in the app's own storage can't outlive an update
  or its key's revocation.
- What the embed keeps of a copy's trust (its keys, its highest release) comes from its own reading of the bundle it
  sent, never from what the app's frame answers. `stageBundle` likewise answers the release read from the bytes given.
- An embed's boot that a restart, a key revoke or an empty direct open starts again supersedes the one in flight: the
  older one stops at its next step instead of also setting the bundle and opening the frame.
- An embed answers the app's hello, so `alto.ready()`, `alto.liveFile()` and `alto.markSpace()` resolve as their
  docs say (no file, 0) instead of rejecting "unavailable"; the app can tell it runs on a site with `alto.onSite()`.
- The boot commands no longer carry `ack`: the sandbox always waits for `alto:loaded:reply`.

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

- An AI call's finish part carries the cost its limit is charged (providerMetadata.alto.costUsd): a call cut off
  upstream reported $0 though it was charged.

## 0.0.32

- The built-in permission dialog shows the app's name as Alto's own questions do: on one line, at most 40
  characters.

## 0.0.31

- Accepting a publisher's new keys (`onKeysChanged`) sticks again: 0.0.30 kept the old keys after the takeover, so the
  next visit asked again and each yes erased the app's data on that device.

## 0.0.30

- A running app can no longer answer in place of its boot page: the embed keeps the identity a boot answer names only
  when its own read of the DID confirms it, and a quick open names the keys that DID lists, so the service worker opens
  a stored build only if one of them signed it.
- With `did` set, a cached or early-read bundle signed as another DID is never opened, and `<AltoApp>` reloads when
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
- An embed forwards an app's AI calls and permission asks to the page above only when its own page is an Alto app's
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

- A copy keeps its own floor (AUI-874): its sandbox origin runs no build below the highest `alto.minimumBuild` (or
  build) stored there, and no other bundle under a build number that already ran there. Your page's record no longer
  gates builds, so a page that loses it, or sends an old one, can't roll the copy back. `alto.minimumBuild` in an
  app's manifest (1 up to its `alto.build`) lets a publisher roll a bad build back to it. `Trust.highest` gates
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
- `checkKeys` and `KeysCheck`: the rule Alto and its embeds follow for an app whose DID may have dropped its keys,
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
  `<AltoApp>` does when `src` changes) doesn't get the last app's features.

## 0.0.15

### A signed bundle at a URL opens faster (AUI-856)

- Cold, the first read of the bundle is 1 MiB, so a small app arrives in one round trip, and the sandbox is handed
  every byte after the head: it reads only the head again, never the app a second time.
- On a repeat visit, the embed remembers the app at that URL (localStorage, `appos:embed:v1:<url>`) and starts booting
  its sandbox while it checks the bundle's head; a build it already holds skips reading its small files.

## 0.0.14

### Every page gets its own copy of an app, and the whole protocol for it (AUI-856)

The sandbox trusts no page over another: Alto, any https site and any app's page get the same protocol. An app now
runs on an origin made for the page around it, a hash of the app's id and the page's origin (26 base32 characters), and
the sandbox checks that origin against the page's as the browser names it. Two pages never share a copy, same-site ones
included (two `localhost` ports, a site's subdomains), and a page can act only on its own. **Apps embedded before ran on
the app's own origin: they start fresh on the new one. Nothing moves.** Once Alto cuts over, the old origins stop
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
- `src: { remote, start? }`: an app served from a URL, as Alto adds one by its address.

A did:web app's DID document is now read in the browser, straight from its host, which must send
`Access-Control-Allow-Origin: *`: the sandbox's server no longer reads DID documents, so it never learns which app runs.

## 0.0.13

### `clipboard` is asked when the app asks, not before it loads (AUI-856)

An app that declares `"clipboard-read"` now asks for it in context (`alto.permissions.request("clipboard")`), and a
`"prompt"` (the default) reaches the built-in dialog or `onPermissionRequest` then: nothing is asked before the app
loads. Once granted, the app calls `alto.restart()` and the host loads its frame again, on the page it was on, with
`allow="clipboard-read"`. `"granted"` in `permissions` still puts it in the frame from the first load. `alto.restart()`
works for any embedded app.

## 0.0.12

### A bundle only the page may read opens from the sandbox's verified copy (AUI-865)

When the bundle's host lets only the page read it (its CORS doesn't admit the sandbox's origin), the page sends the
bundle whole, as before 0.0.11, but asks the sandbox first whether it holds that build: a later visit opens the copy
it verified and stored, instead of checking and storing the whole bundle again.

## 0.0.11

### A signed bundle at a URL loads by range, never downloaded or stored whole (AUI-865)

`<AltoApp src>` and `embedApp` with a signed `.swbn` at an https URL now load it as Alto loads the apps their host
serves: the page reads the bundle's head and small files by HTTP Range requests, and the app's sandbox reads the rest
from the same URL, file by file, each checked against the bundle's signed file list. A 105 MB app no longer has to be
downloaded first, and no longer fails to store in WebKit. The bundle's host must answer Range requests and send
`Access-Control-Allow-Origin: *` (the sandbox's origin reads it too); GUIDE.md, "Serving a signed bundle". A host
without Range still works, slowly. Bytes, unsigned bundles, non-public URLs, bundles signed without a file list and
hosts whose CORS admits only the page load whole, as before.

## 0.0.10

### `clipboard`: reading the clipboard, for an app that declares it (AUI-856)

`permissions` takes `clipboard` beside `ai`, and `Capability` gains `"clipboard"`. An app whose manifest lists
`"clipboard-read"` in `alto.permissions` gets `allow="clipboard-read"` on its frame only once it's granted: `"prompt"`
(the default) asks the visitor before the app loads, since a frame's `allow` is set when it navigates. The browser asks
the visitor too.

## 0.0.9

### An app's apps run in its own sandbox, a local one too (AUI-844)

In an Alto app's own page, `<AltoApp>` and `embedApp` default to the sandbox that page runs in, so an app hosting
apps in a local or test sandbox keeps them there rather than in the hosted one. An unsigned bundle may come over http
from a `*.localhost` name as well as `localhost` and `127.0.0.1`: in a local sandbox, that is an app's own origin.

## 0.0.8

### Apps can host apps (AUI-844)

`<AltoApp>` and `embedApp` work in an Alto app's own page, at any depth. When the host page is itself framed, the
app runs on an origin of its own for that page (a hash of the app's id and the page's origin, so a deeper chain is
folded in one step at a time and spelled out nowhere), with its own storage, and its AI calls and
permission asks go up as the host page's own, to Alto or the site on top; the page's `permissions`, `services` and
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

`embedApp`, `loadBundle`, `aiGateway` and the host types (`.`), `<AltoApp>` (`./react`), and `aiResponse`,
`aiErrorResponse` and `readErrorReports` (`./server`), as `@assistant-ui/appos` 0.0.5 had them. `@alto-os/sdk`
is now the app side (its SDK and build tools); its changelog has this package's history until 0.0.5.
