# @assistant-ui/appos

## Unreleased

- `canWrite(roles)`: whether a LiveWorker's roles may change it (owner or editor), so a page can show a viewer a
  read-only view instead of controls the file refuses.

## 0.0.40

- `@assistant-ui/appos/statewire`: Statewire for appOS apps, from the package rather than appOS's repository (it was
  `appos-statewire`, never on npm). The LiveWorker serves a file's Statewire host with `statewireFile` (and keeps its
  MCP events with `fileEvents`; `canWrite` and `AppOSClaims` read the caller's roles), and the page connects over
  `cloudTransport`. It needs statewire 0.38, an optional peer dependency: an app that doesn't use it needs no
  `statewire`. The names are the same as `appos-statewire/server` and `appos-statewire/client`, now in one entry. The
  file's host is served with statewire's `serveHost` (0.38 moved the router it used to `@statewire/router`).
- The deprecated `appos.dbat.fetch` and `appos.dbat.token` are `backend.fetch` and `backend.token`: appOS's controls
  among `dbat.fetch`'s calls go through the shell again, instead of straight to the file's host.

## 0.0.39

- A personal host whose own page frames the app (nomOS's) counts as the app's home: when that shell names no DBAT
  broker and doesn't take `appos:dbat-broker`, `backend.fetch`'s data calls to its own files go over its port, as
  before 0.0.35's direct calls, instead of failing with `no-broker` behind appOS's "Sign in to continue" sheet.
  `backend.connect` there rejects with `unsupported`, so an app falls back to its HTTP transport. appOS's own shell, and
  files on other hosts, are as before.

## 0.0.38

- `appos()` writes each LiveWorker it builds to `backend/<Class>.js` (the first class whose `main` names that source),
  so two sources never share a module, and fails the build when the page's build already has a file there.

## 0.0.37

- `appos()` builds an app's LiveWorkers: a manifest that names a LiveWorker's source
  (`"appos": { "actors": { "Game": { "main": "backend/index.ts" } } }`) gets it bundled into the app as one ES
  module (only `cloudflare:*` and `node:*` stay imports), and the built manifest names that module. In
  the app's own backend code, `react` is `@assistant-ui/tap`'s react-shim when the app has it, as statewire hosts
  need. A manifest that names a built module already is left as it is.

## 0.0.36

- `pack()`, and the `appos()` Vite plugin and the Next.js adapter that use it, write an appOS bundle: a `.wbn` whose
  integrity section holds a SHA-256 of each file (and of the index and primary URL), unsigned. A build with a file of
  the chunk cutoff or more is packed as before, with chunk tables. appOS, `@assistant-ui/appos-host` 0.0.50 and the
  CLI read both formats.
- A file made on this device while signed out moves to a host only for an app whose manifest says
  `"appos": { "movesIn": true }`; any other app's file stays on this device.
- `LanguageModel`: with tools, Stop now stops before the next tool call runs, and each call it didn't run gets an error
  result ("Stopped before it ran."), so the conversation never holds a call without a result.

## 0.0.35

- `appos.embedFile(slot, address)`: a file shown in this page, in the app that opens it, live and read-only. appOS,
  not the app, finds the file at the address, checks the person may open it and that its app allows it (the file's
  app's manifest says `"appos": { "embeddableFiles": true }`), and runs that app's frame on it over the slot as a
  viewer, whatever the person's role, so nothing clicked in the slot changes the file. The app gets `{ remove() }`, as
  from `appos.embed`, and never the file's data, its app or a token. A file that won't show (can't be opened, or its
  app doesn't allow it) shows "Can't open this file" and why in the slot. The slot keeps the size the app gives it.
  `appos.setSelection` reaches it as it reaches an embedded page.
- A file shown in another app (its hello's `embedded.role` is `"viewer"`) sends `x-appos-role-cap: viewer` on its own
  calls to its host (`appos_cap=viewer` on a socket): the host runs them as a viewer.
- Fixed: importing `@assistant-ui/appos/next` (0.0.33, 0.0.34) threw ERR_INVALID_URL_SCHEME, and so did
  `@assistant-ui/appos/vite`. Publishing now checks that every built entry imports in plain Node.
- Fixed: a sign-in (`liveWorker.oauth`'s `signIn()`) rejected with `timeout` ("appOS did not answer") after 20
  seconds while appOS's "wants to sign you in" dialog still waited on the person. Requests that wait on the person
  (sign-in, `permissions.request`, `connections.add`, `install`, connecting another host) no longer time out while
  they decide; Cancel rejects with `declined` as before.
- Fixed: on a page appOS served whose sandbox agent didn't run (a policy or browser refused it), the SDK took the page
  framing the app for appOS. It now talks to no parent there: calls reject with `no-shell`.
- Notifications reach people's devices. An app that lists `"notifications"` in `appos.apis` has its LiveWorkers'
  `env.appos.notify()` notices pushed to the devices where the person turned notifications on, even with appOS
  closed, once they allow the app (appOS asks as it opens; the frame can't ask). A manifest without `appos.apis`
  doesn't get it. `notify({ title, body?, user?, key? })`: a newer notice with the same `key` (1 to 64 printable
  ASCII) from the same file replaces it; `env.appos.removeNotification({ key, user? })` takes it away. A notice opens
  its file when tapped. Pushes count toward notify's 30 per file per hour.
  The build adds `"notifications"` to `appos.apis` when the app's code or its built LiveWorker calls
  `env.appos.notify`.
- Fixed: when the host refused the owner's Approve or Deny of a newer build (its identity couldn't be checked just
  then, the version can't run here, no update is waiting), the sheet closed and nothing said so. A sheet now shows the
  host's message, with Try again when the identity check was offline.
- Forks. "Fork…" in an app's menu makes the build on this device your own app: signed with a new key
  made here, so a new `did:key` on a new origin, with none of the original's storage, tokens, sign-ins or grants. The
  fork's signed manifest gets `appos.heritage` (`[{ did, name?, version?, build?, forked? }]`, oldest first): credit
  only, shown as "Forked from Mail by example.com" with no check mark, and never trusted for anything.
- `POST /actor/<id>/_fork` on the appOS cloud copies a file's database and blobs into a new file, of the same app or of
  a fork of it. Owner only, from appOS's own page; the vault, sharing, links, web access and schedules are never
  copied.
- `appos.files.fork(key, { into? })` (the Files app only): "Duplicate" and "Fork into <fork>…" on a file's menu. With
  `into` (a DID from the file's new `forks` field in `appos.files.all()`: the forks the user made on this device),
  appOS asks the owner first; it rejects with
  `cancelled` on a no. Resolves to the copy's name.
- `backend.fetch` sends the app's data straight to its file's host with the app's own token (DBAT), never through the
  shell; appOS's controls (`/actors`, `/trash`, a file's `_info`, `_members`, `_profiles`, `_upgrade`, `_invite`,
  `_join`, and the calls only the shell makes) still go through it. With nobody signed in, or a host without a broker,
  it rejects with CloudError `no-broker` (and appOS shows Sign in) instead of answering a 401.
- `backend.connect` answers a real `WebSocket`, opened straight to the host the same way, not the shell's
  `BackendSocket`. Its `protocol` is `""` when the backend chose none.
- `backend.token()`: the app's own token, `{ token, expires_in }`.
- Each direct call goes to the host of what it reaches, with that host's token: a file on another host to that host,
  and the app's server (`/server/…`, `/whoami`) to appOS's own, whichever file the frame runs.
- `BackendSocket` is now only a deprecated name for `WebSocket`. The shell still relays sockets for apps built on 0.0.34 and older, until Jan 14, 2027.
- Deprecated: `appos.dbat.token`, `.fetch` and `.connect`, now `backend.token`, `.fetch` and `.connect`. They stay
  one more release.
- Experimental: `appos.dbat.connect(path, protocols?)`, a WebSocket to the app's backend straight from its origin with
  its own token (in the `appos.bearer.` subprotocol), so live connections don't pass through the shell either. The host
  checks it as it checks `appos.dbat.fetch`.
- Copies of a `did:web` or `did:plc` app follow the feed its DID document names (the `AppOSUpdates` entry), re-read
  with every identity check, over the manifest's `appos.update`. `appos.update` is the feed of a `did:key` app, and the
  fallback when the document names none; `appos publish` warns when the two differ.
- `appos.dbat.fetch()` shows the same sheets as `backend.fetch` for what the person can act on: Sign in when they're
  signed out of the host, and a file's pending or denied upgrade.
- `appos.dbat.fetch()` and `.token()` for a file on another host whose broker wants the person first (sign in
  there, or let this appOS use their account): the shell shows "Connect <host>", opens that host's sign-in in a window
  of its own, and the call asks again once the host hands out tokens.
- Experimental: host-owned sign-in. `liveWorker.oauth(client)` answers where the file's sign-in to a provider stands
  (`OAuthState`: `needs-client` with the host's `redirectUri` and `setClient`, `signed-out` with `signIn()` and the
  last try's `error`, or `signed-in` with `signOut()`); `client` (`OAuthClient`) names the provider's endpoints, scopes
  and the config names of its client id and secret, never the values. Google's code goes to the host's
  `https://<host>/dbcr/<app DID>/callback` and on to the file's backend, which redeems it; the backend asks for a
  token with `env.appos.oauth(client).token()`. The page never sees a code or a token, and no frame or third-party
  cookie is involved, so it works in Safari.
- Removed `appos.relay` and `appos.signInRedirect` (experimental, deprecated): sign-in is host-only, and appOS's shell
  takes the tab only to the open file's own host (`/dbcr/<DID>/start`). Use `liveWorker.oauth`. The manifest's `"sign-in"` covers `liveWorker.oauth` too.

## 0.0.34

- `LanguageModelCallUsage.finishReason`: why each model call ended, as the AI SDK's `FinishReason` (`"stop"`,
  `"length"`, `"content-filter"`, `"tool-calls"`, `"error"`, `"interrupted"` or `"other"`), on the session's `"usage"`
  event. `"length"` means the answer was cut off at its output limit, which may be below `maxOutputTokens` when the
  shell shortened the call to fit the app's AI spend limit: check it instead of comparing `outputTokens` with the limit.

- `appos.dbat.token()` (experimental): a DID-bound token from the host this app runs on, `{ token, expires_in }`, for
  this app only (`aud` its DID, `origin` its origin, 10 minutes), from the host's broker frame window to window; the
  shell never holds it. A backend checks it with the host's `/.well-known/openid-configuration` `jwks_uri`. Rejects
  with `"no-broker"` on a shell without one, else with the broker's error.
- `appos.dbat.fetch(path, init?)` (experimental): a call to the app's backend on the host (`/actors`, `/actor/<id>/…`,
  `/server/…`, as `backend.fetch` takes them), sent straight from the app's origin with its DBAT token, so the shell
  never sees it or what it carries. The host takes the token only from the origin it was handed to. Not for live files
  on other hosts or live connections, and Trash, deleting, sharing, opening to the web and agents answer 403
  `"shell-only"`. `backend.fetch` is unchanged. The calls go to the host the app's file names (a cloud file's, or with
  none, the shell's own origin as the browser says it), never to a host the page names: a page whose broker is on
  another host rejects with `"wrong-host"`. On a site (appos-host), which opens no file, they go to the site's host.
- `appos.relay.claim()` also resolves with `authorize_hash`: the relay's base64url SHA-256 of the `authorize` URL it
  sent the person to. Compare it with the one you made, since a shell could swap in another sign-in page.

## 0.0.33

- `appos.relay.url()`'s label is the whole SHA-256 of `"appos:relay\n" + DID`, 52 base32 characters, as every appOS
  label now is: each app's relay has a new address, so register its new `/callback` with the provider.
  `appos.relay.claim()` sends `{ did, chain }`, and the relay checks both before the person's tap reaches its storage.

- `appos.relay` (experimental) follows the DID-Bound Code Relay (DBCR): every app has a relay of its own,
  `appos.relay.url()` (async: `https://<label>.relay.auiusercontent.com`, from the app's DID), and there is no shared
  relay. `appos.relay.start(relay, { authorize, claimState })` takes the provider's whole sign-in URL and the app's own
  state; `appos.relay.returned()` reads how the tab came back (`{ ok: true }` or `{ error }`); `appos.relay.claim(relay,
  iframe)` resolves with `{ did, claim_state, result: { code } }`, and rejects with `"none"`, `"wrong_origin"` or
  `"expired"`. The relay's claim frame hands the code, on the person's tap and with storage access, to this app's
  origin only.
- `appos.signInRedirect(url)` (experimental): DBCR's Go. Takes the whole tab to a relay's `/start` once the person says
  yes to appOS's question naming its origin; appOS adds its own part (`shell`, `redirect_uri`, `state`), and reopens
  the app with `dbcr=ok` or `dbcr_error` in its address. No `return` any more.
- `appos.onLiveFileRemoved`: the shell keeps the removed files' ids until the callback's promise resolves, so a launch
  closed before its deletes ran (or a callback that rejects) gets the same ids again next launch. Up to 5000 wait, not 200.
- `appos.files.delete(key, { expect })` (the Files app only): `expect` is what the caller showed the person, `"trash"`,
  `"delete"` or `"remove"`. When the shell would now do something else (the file's app was installed in another tab
  while the menu was open, say), it does nothing and rejects with CloudError `"changed"`, whose `details.kind` is what
  it would do now. Without `expect`, nothing changes.
- OS roles: one app per person does a job for every other app, picked in appOS Settings under Roles and nowhere
  else. The first is `ai-gateway`, which serves every app's AI calls. An app declares the roles it can fill in its
  manifest (`"appos": { "roles": ["ai-gateway"] }`); as shipped, appOS offers only the apps it lists for a role by DID, and
  any other with developer mode on. The holder's home file gets the host's calls with `env.appos.caller().serving`,
  `{ role, app }`, naming the app that called. Nothing changes for apps that call AI: `appos.LanguageModel` and the AI
  SDK in an app's server keep working, served by the person's AI gateway app when they picked one, else by appOS's
  own. A gateway app's missing setup fails a call with `not-configured`.

## 0.0.32

- `appos()` and `withAppOS` read the app's built server (`appos.server`) for `appos.apis` too: a model call there (the
  AI SDK's gateway provider, model strings) adds `"ai"`, so a server's AI isn't refused after its next build. A
  manifest whose `appos.server` module the build doesn't have gets `"ai"`.

## 0.0.31

- `appos()` and `withAppOS` see `appos.files.delete()` as the `"files"` API too: the calls they look for are now every
  call of `appos.files`, kept in step with it. They look only for calls on `appos.files`, so an app's own `files`
  object (an IndexedDB store, a Map) no longer counts.
- An app's server's model calls are refused with code `"not-declared"` when its build's manifest lists `appos.apis`
  without `"ai"`, before any grant is read.

## 0.0.30

- An app's manifest lists the appOS APIs it may use in `appos.apis`: `"ai"`, `"microphone"`, `"files"` and
  `"install"`. It is a ceiling, not a grant. In a manifest that has the field, a call to an API it doesn't list fails
  at once with code `"not-declared"`, naming the entry to add, and appOS asks nothing: `appos.LanguageModel` and
  `aiCall` without `"ai"`, `appos.voice` without `"microphone"`, `appos.files`, `newLiveFile`, `openLiveFile` and
  `shareFile` without `"files"`, `appos.install` without `"install"`; `appos.permissions.query()` and `request()` of
  `"ai"` or `"microphone"` reject the same way. `"files"` and `"install"` are declared, with no prompt; `"ai"` and
  `"microphone"` are still asked the first time a feature needs them. A manifest without `appos.apis` keeps every API,
  as before. What `appos.network`, `appos.actors`, `appos.server`, `appos.connections`, `appos.storage`,
  `appos.openWeb`, `appos.mcp` and `appos.permissions` declare stays theirs.
- `appos()` (Vite) and `withAppOS` (Next.js) fill the built manifest's `appos.apis` with the APIs the app's code
  calls, keep what it lists, and say what they added. A manifest without the field gets one.

## 0.0.29

- `appos.liveWorkers.revoke(id, user)` takes the person's role away again, as before 0.0.28, from the app's page or
  its server: removing access is the app's to do. 0.0.28 opened the Share sheet instead, which an app's server, with
  no one to click, could not use. Adding someone, changing a role and making links stay the Share sheet's.

## 0.0.28

- Who a file is shared with is the person's choice in appOS's Share sheet, never an app's call.
  `appos.liveWorkers.revoke(id, user)` opens the Share sheet for the file, where its owner takes the role away, and
  resolves once it shows. An app's own calls to a LiveWorker's `_members`, `_links`, `_invite` or `_join` are refused
  (403 `shell-only`); the first three open the Share sheet instead.
- A share link is joined in appOS, once the person says yes to it, before the app opens. `liveWorkers.launched()`
  still answers the link's LiveWorker, joined.

## 0.0.27

- An app's server (its route handlers, `appos.server`) runs only in the appOS cloud inside appOS. Signed out, its
  routes answer 401 `{ "error": "sign-in-required" }` and appOS shows "Sign in to use this app" in the app's pane;
  with the cloud unreachable (or none in that appOS) they answer 503 `{ "error": "cloud-unavailable" }`. The page
  loads `/_appos/server.js` only with no appOS shell: in a tab of its own, or embedded in a site with appos-host.

## 0.0.26

- A Next.js app's route handlers no longer run in the page when the appOS cloud can't be reached: the request answers
  503 `{ "error": "cloud-unavailable" }`, and the page doesn't load `/_appos/server.js`. Signed out, outside appOS
  and in a site's embed, the page still runs it.

## 0.0.25

- `appos.openSettings()` opens Settings only from the person's click or key press in the app, within a few seconds of
  it. A call without one (on load, from a timer, after an error the app wasn't asked about) rejects with code
  `"needs-user-gesture"` and nothing opens. Call it from a button's handler, as after a `"not-configured"` error.

## 0.0.24

- `appos.launchData()` is deprecated: nothing makes file links (`#d=`) any more. It goes in the next release, with the
  shell's opening of those links and of a bare `/a/<did>`.
- The SDK's sheets name the app as appOS does, from its manifest (`short_name`, `name`), else its page's `<title>`.
  `appos.setName()` is deprecated: drop the call (it still names the sheets while it stays).
- `appos.share(id)` opens appOS's Share sheet for the file and resolves once it shows. It no
  longer makes a link of its own or takes a role, and answers nothing: the person makes and copies links in the sheet.
- `appos.openShare(id)` is deprecated: it is the same call as `appos.share(id)`, an alias for now.
- `appos.LanguageModel`: `maxOutputTokens` on `create()` and `prompt()`, how much one model call may write (4,096
  unless set, up to the model's most); `stopWhen` on a prompt, called after each step that called tools, which ends
  the prompt when it returns true; `usage` counts `cacheReadTokens` and `cacheWriteTokens`. The shell now caches every
  call's prompt (Anthropic's automatic prompt caching) unless the call places its own breakpoints, so a session's
  later prompts read the conversation from the cache. A prompt with `stopWhen` has no 32-step limit: it ends its own
  loop. A call the model refused rejects with code `"refused"`, after the shell's refusal fallback (on every Claude
  model but Haiku) had its turn.
- `LiveWorkerInfo.storage`: the room a file's blobs have, `{ bytes, blobs, most }`, as the cloud already sent it (null
  on a host that keeps no blobs).
- `liveWorkers.open(id)` joins the share link that launched the app on `id` first, so someone new to the file can open
  it. Every `open()` of it shares that one join, and the link is spent only once the join succeeds or is refused.
- `Capability` names `"local-network"`, which the shell already answers, so `appos.permissions.query("local-network")` compiles.
- `appos.onSite()`: whether a site runs the page (appos-host's embed) rather than appOS.
- `pack()` now leaves out dot files and most of `.vite`, so a project's `.env` no longer lands in a bundle. `pack()` and
  `appos-pack` leave out dot files and folders (`.env`, `.well-known` and the like) and all of `.vite` but
  `appos-startup.json`, as `appos pack` does, so a folder packs into the same bundle whichever command packed it.

## 0.0.23

- The optional peer dependency on `@ai-sdk/provider` is gone: only 0.0.22's removed `./ai-sdk` needed it, and npm
  enforces an optional peer's range, so 0.0.22 beside `@ai-sdk/provider` 3 failed to install (ERESOLVE).

## 0.0.22

### Fixes

- Importing the package on a server no longer throws: it reads `document.title` and `location.hash` only where they
  exist (0.0.21's index.js threw "document is not defined" in Node, as in a Next.js client component's server pass).
- `aiCall`'s stream ends with the signal's reason when the call is aborted.

### Removed: exports no app uses (Simon's export cleanup, AUI-892)

- `@assistant-ui/appos/ai-sdk` and `apposModel()` are gone: `appos.LanguageModel` is how an app calls a model.
- `showSheet`, the deprecated `GithubInit` type (use `ConnectionInit`; 0.0.7's note said it was gone, it is now),
  `LiveWorker.websocket()`, `appos.liveWorkers.grant()` (a share link gives a role; `revoke()` stays),
  `LiveText.rev`, and `writeApp` from `./next` (the adapter still runs it).
- Types that were exported from their modules but never reachable from the package: `DefaultManifest`, and the
  LanguageModel helpers `Role`, `ContentType`, `ThinkingEffort`, `ExpectedIO`, `MessageContent`, `CreateMonitor`.

## 0.0.21

### The appos() Vite plugin writes no note again

0.0.20's `node_modules/.appos/vite.json` is gone: the appos CLI finds a Vite app's build as the folder whose index.html
is newest, which needs no note and works with every version of the plugin.

## 0.0.20

### The appos() Vite plugin names the app folder it wrote

Each `vite build` with `appos()` writes `node_modules/.appos/vite.json`, `{ "app": "<folder>" }`, as a Next build writes
`next.json`: the appos CLI finds the build from it, however the config loads the plugin.

## 0.0.19

### A Next build names the app folder it wrote

Each `next build` with the adapter writes `node_modules/.appos/next.json`, `{ "app": "<folder>" }`, the app folder it
wrote relative to the app's: the appos CLI reads it to find the build under any distDir, with or without `--no-build`,
instead of loading next.config itself.

## 0.0.18

### A build only for appOS reads the app's tsconfig as Next does

The include of the tsconfig a build only for appOS checks with is read with Next's own tsconfig parser, so a comment
after a trailing comma no longer drops the app's include for Next's default. The docs say where the build goes as it
is: `<distDir>/cache/appos/`, `.next/cache/appos/` by default.

## 0.0.17

### Pipeline the backend handle's first call

`backend.fetch()` and `backend.connect()` now queue their first request onto the `MessagePort` in the same step that
hands the port to appOS, without waiting a message round-trip for `appos:backend:reply` first.

## 0.0.16

### A build only for appOS checks its own types

0.0.15's build only for appOS checked types with the app's include, so with the app's `.next/types` (stale, or from
another build) and not its own. It now writes to `.next/cache/appos/` (the app's own `next build` empties everything in
`.next/` but `cache/`, and every app ignores `.next/`), and checks types with `node_modules/.appos/tsconfig.json`,
which now extends the app's tsconfig and includes what the app's includes, but for `.next/`'s types, and the build's own
types. In 0.0.15 the build wrote to `node_modules/.appos/next/`, where the app's `node_modules` exclude kept its types out.

## 0.0.15

### A build only for appOS writes its own folder

A `next build` with the adapter set through `NEXT_ADAPTER_PATH` (`appos pack`, a site building an app it embeds) now
writes to `node_modules/.appos/next/` instead of the app's `.next/`, so it can run beside the app's own `next build`.
It checks types with `node_modules/.appos/tsconfig.json`, which extends the app's tsconfig, so the app's tsconfig.json
is left as it is. A build through `withAppOS` still writes `.next/appos/` next to the app's own build.

## 0.0.14

### `appos.delayShow()`: the app says when it's ready to show (AUI-876)

appOS now shows an app's frame once its page has first painted, not at its load, so an app that builds itself in
script no longer shows blank first. An app that paints before it looks ready (a skeleton, a page that waits on data)
calls `appos.delayShow()` as it starts and the function it returns once it is ready: appOS shows the app once every
hold is released, and after a few seconds at most. Outside appOS it does nothing.

## 0.0.13

### Pack startup assets together

The Vite plugin puts the entry page, manifest, initial JavaScript and CSS first in a bundle. Once signed, a
supporting sandbox can start the app without first downloading lazy views and backend code.

## 0.0.12

### The SDK talks only to the parent appOS checked (AUI-874)

In appOS's sandbox the SDK now sends to, and hears from, only the parent the sandbox checked for the page, never
whichever page frames it. Outside appOS's sandbox nothing changes.

## 0.0.11

### `appos.restart()`, and `"clipboard"` as a permission the app asks for (AUI-856)

`Capability` gains `"clipboard"`: an app whose manifest declares `"clipboard-read"` (`appos.permissions`) asks when it
needs to read, with `appos.permissions.request("clipboard")`. Its frame may read only from its next launch, so on
`"granted"` it calls the new `appos.restart()`: appOS starts the app again in a fresh frame, on the page it was on. The
promise never resolves; it rejects where nothing can restart the app, and outside appOS it reloads the page.

## 0.0.10

### `pack` keeps a build's own `node_modules` and TypeScript's standard library (AUI-856)

`pack` (`@assistant-ui/appos/pack`, and so `appos()` for Vite and the Next.js adapter) now keeps `node_modules` folders
below the top of a build's output, a library the app serves as files, and still leaves out a project folder's
installs. It follows no symlink out of the folder, and it keeps TypeScript's `lib.*.d.ts` files, which an editor in the
app reads, while leaving out other declarations.

## 0.0.9

### `"atproto"` is a connection: apps publish to the person's Atmosphere account (AUI-856)

`Capability` gains `"atproto"`. An app declares `appos.connections.atproto { "scopes": ["repo:<collection>"] }`, asks with
`appos.permissions.request("atproto")`, and publishes with `appos.connections.fetch("atproto", …)`: only creating,
changing and deleting records of the declared collections in the person's own repo.

## 0.0.8

### `appos()` for Vite takes the app's server (AUI-844)

`appos({ server: { main: "server.ts", routes: ["/api/chat"] } })`: `vite build` bundles `main` (a module whose default
export is `{ fetch(request) }`) into `_appos/server.js`, declares it as the manifest's `appos.server`, and runs it from
the page where appOS has no cloud for the app, as `withAppOS` does for a Next app's route handlers.

## 0.0.7

### `withAppOS` puts the Next.js adapter in next.config, and it needs no esbuild install (AUI-843)

`import { withAppOS } from "@assistant-ui/appos/next"` and `export default withAppOS(nextConfig, { out, manifest })`:
it sets `adapterPath`, so `next build` packs the app into `out` (relative to the app's folder, default `dist/app.wbn`),
and `manifest: false` works as in `appos()` (the build fails when no page links a manifest). `next dev` is untouched,
and a `NEXT_ADAPTER_PATH` in the environment still wins. `APPOS_OUT` is no longer how an app names its bundle: use
`out`. The adapter now bundles with `esbuild-wasm`, a dependency with no install script, in place of the optional
`esbuild` peer: a Next.js app drops `esbuild` from its devDependencies (and pnpm's `allowBuilds` entry for it).

### `appos.connections`: accounts at other services, GitHub the first (AUI-800)

`appos.connections` lists, adds, removes and fetches through a person's connections (`list()`, `add({ url, label })`,
`remove(id)`, `fetch(id, url, init)`), declared in the manifest's `appos.connections`; the app never sees a token or a
key. New types `Connection` and `ConnectionInit`. `appos.github` stays, now a connection; its `fetch` takes a
`ConnectionInit` (`GithubInit` stays as a deprecated alias of it).

### `appos-pack <dir> [--out <file>]`, a bin (AUI-843)

The package now has a command for `pack()`, for an app built without Vite or Next.js: `appos-pack site --out
dist/app.wbn` packs the folder (`--out` defaults to `dist/app.wbn` and must be outside it; `[hash]` works as in
`pack()`) and prints what it packed, as `appos()` does. `--help` says the rest.

## 0.0.6

### Breaking: `@assistant-ui/appos` is the app side; the host side moves to `@assistant-ui/appos-host` (AUI-843)

`@assistant-ui/appos` is now what an app imports: the SDK (`appos`, `appos.LanguageModel`, the backend handle,
LiveWorkers, …, until now the unpublished `appos-client`), `./ai-sdk` (`apposModel`), and the build tools `./vite`,
`./next` and `./pack`, unchanged. What a website that runs apps imports (`embedApp`, `loadBundle`, `aiGateway`, the
types, `./react` with `<AppOSApp>`, `./server` with `aiResponse`, `aiErrorResponse`, `readErrorReports`) moves to
`@assistant-ui/appos-host`, under the same names. No re-exports: a site imports
`@assistant-ui/appos-host`, `@assistant-ui/appos-host/react` and `@assistant-ui/appos-host/server` in place of
`@assistant-ui/appos`, `/react` and `/server`, and an app imports `@assistant-ui/appos` in place of `appos-client`.

### `appos()` links the app's manifest, and writes one for an app without (AUI-843)

appOS requires a web app manifest and finds it as the web does, by `index.html`'s `<link rel="manifest">`. When the
page links none, `appos()` now adds the link: to `public/manifest.webmanifest` or `public/manifest.json`, or, for an app
with neither, to a `manifest.webmanifest` it writes into the build and serves in `vite` dev, named for the page's
`<title>`, else `package.json`'s `name` without its scope, starting at `/`. The page's own link always wins.
`appos({ manifest: false })` adds nothing (a new option). The Next.js adapter likewise links `public/`'s manifest or
the one it writes from every page that links none, and names the one it writes the same way (a `<title>` with `&amp;`
now reads `&`, and a package name loses its scope).

### Breaking: `vite build` and `next build` write only the bundle, `dist/app.wbn` (AUI-843)

`appos()` now has Vite write the unpacked app into `node_modules/.appos/dist/` and packs it into `dist/app.wbn` (in
`build.outDir`), so `dist/` holds only the bundle; a build empties `dist/` first, as Vite does. The default was
`app.wbn` in the Vite root. `out` still names any other path. The Next.js adapter packs into `dist/app.wbn` too (was
`app.wbn`); `APPOS_OUT` still names any other. `appos sign`, `pack` and `push` find a Vite build in
`node_modules/.appos/dist/`.

## 0.0.5

### Breaking: `<AppOSApp>` moves to `@assistant-ui/appos/react` (AUI-825)

`import { AppOSApp, type AppOSAppProps } from "@assistant-ui/appos/react"`. Everything else stays in
`@assistant-ui/appos`, which now loads no React: a site that uses `embedApp` or `loadBundle` without React builds
without installing it. In 0.0.4 the entry imported `react` at its top, so a bundler failed on it (Vite:
`MISSING_EXPORT`) unless React was installed, though React is an optional peer.

### The Next.js adapter packs the build (AUI-825)

`@assistant-ui/appos/next` now packs the `.next/appos/` folder it writes into an unsigned `.wbn` after `next build`, as
`appos()` does for `vite build`: `app.wbn` in the app's folder, or the path in `APPOS_OUT` (relative to that folder,
`[hash]` as in `pack()`). An app no longer needs its own script calling `pack()`.

### esbuild is an optional peer (AUI-825)

Only the Next.js adapter uses esbuild, so it is no longer a dependency: installing `@assistant-ui/appos` runs no install
script, and pnpm 10+ no longer stops a fresh install to ask about esbuild's. A Next.js app adds `esbuild` to its
devDependencies; without it the adapter says so. esbuild works without its install script (with pnpm,
`allowBuilds: { esbuild: false }`).

## 0.0.4

### Breaking: `appos.ai.stream()` is gone; `appos.LanguageModel` is the Prompt API (AUI-799)

`appos-client`'s `appos.LanguageModel` (also exported as `LanguageModel`) has the browser's Prompt API shape
(`availability()`, `create()`, `params()`; `prompt()`, `promptStreaming()`, `append()`, `clone()`, `destroy()`,
`measureContextUsage()`; `initialPrompts`, `responseConstraint`, `tools` with `execute`, `signal`), over the same
`appos:ai` call, with appOS's `model` hint, `usage` and `reasoning` as additions. `appos.ai.stream()` and the `ai`
namespace are removed: use `session.promptStreaming()`, or `apposModel()` from `appos-client/ai-sdk`.

The host's `ai` port (`serveAiPort`) now adds what each call cost to its `finish` part, as `providerMetadata.appos`
(`{ model, costUsd }`).

### Breaking: `@assistant-ui/appos/next` no longer exports `serverEnvNames` (AUI-777)

Nothing called it: the adapter reads the app's server env itself when it builds. The build still lists the server env
names it finds, as before.

### Breaking: light or dark is plain `prefers-color-scheme` (AUI-799)

`colorScheme` on `<AppOSApp>` and `embedApp` is unchanged: it sets the iframe's CSS `color-scheme`, which the browser
makes the app's own `prefers-color-scheme` (WebKit, and Chrome from 159), from the app's first paint and live as it
changes. That is now the only channel. Removed:

- The `appos:color-scheme` message. The host no longer sends it, and the sandbox ignores it from older hosts.
- What the sandbox did with it in the app's page: the `dark` class, `color-scheme` and `data-appos-color-scheme` on
  `<html>`, the `appos:color-scheme` window event, and `<html data-appos-theme="manual">`.
- `theme` (`get`, `onChange`, `autoApply`), `appos.theme` and the `ColorScheme` type from `appos-client`.

An app styles with `@media (prefers-color-scheme: dark)`, `light-dark()` or Tailwind's `dark:` on the media query
(`@custom-variant dark (@media (prefers-color-scheme: dark))`, not `.dark`), and reads the scheme with
`matchMedia("(prefers-color-scheme: dark)")` and its `change` event. In Chromium before 159 the app follows the
system instead.

### Added: `@assistant-ui/appos/vite` (AUI-799)

`appos({ out })` is a Vite plugin that packs what `vite build` writes into an unsigned .wbn at `out`, relative to the
Vite root (default `app.wbn`; `[hash]` as `pack()` takes it). It runs on `vite build` only, and a failed build is left
alone. `vite` is an optional peer (`^8`).
