## App identity

The sandbox runs each app in an iframe. It checks which app is opening, which page is showing it and which local copy belongs to that pair. A service worker serves the app’s files from that copy. The app can’t register one of its own or remove this one, and `navigator.serviceWorker.getRegistrations()` doesn’t list it. For a working example start with [Embed an app](#/embed-an-app).

A signed bundle carries a **decentralized identifier** (DID). A publisher can specify the identity in the [manifest](#/manifest) or when signing. Moving the same signed app to another download URL can keep its identity. Signing as a different DID normally creates a different app.

### Supported DID methods

| Method | Where Alto checks the key | What to plan for |
| --- | --- | --- |
| `did:key` | The public key is part of the identifier. | Simple release with no identity server. Replacing the key changes the DID. |
| `did:web` | `https://<host>/.well-known/did.json`, or `https://<host>/<path>/did.json` for a path such as `did:web:example.com:apps:reader`. | A public domain and continued hosting of the document. |
| `did:plc` | `https://plc.directory/<did>`. Alto accepts a 24-character lowercase base32 identifier after the prefix. | Control of the PLC identity and its signing entry. |

For web and PLC identities, the browser requests the document directly without credentials or redirects. Allow cross-origin reads with `Access-Control-Allow-Origin: *`, keep it within 64 KiB and serve it promptly. The app’s first open needs the publisher to be reachable, and so does the first open of each new release. The cloud also checks identities for builds it deploys.

### Signing keys & rotation

Use [`alto keygen`](#/release-commands/keygen-and-sign) to generate a key and see a sample domain document. New CLI keys use P-384. Alto still accepts older Ed25519 keys. A valid signature establishes who can update the app. It doesn’t tell you what the app will do with access you grant.

For `did:web` the document ID must match. Its `assertionMethod` can include signing methods directly or reference entries in `verificationMethod` by their full IDs. The method’s controller must be that DID. For `did:plc` the signing method is named `<did>#alto`. Older documents can use `#appos`.

To rotate a domain key, publish the new verification method before distributing builds that depend on it. Check an installed copy and a fresh install. A copy whose signer is no longer authorized can stop opening. Keep a working update path available.

The current runtime can recheck keys after ten minutes. If the publisher can’t be reached, a web or PLC copy can still open the build it already checked, for **less than seven days** after its last successful check. A new release waits until the publisher answers. If an embed’s `src` already serves that release, the embed fails with `publisher-unavailable` until then, even if it holds the earlier build. This doesn’t promise that the entire app or a hosted file works offline. If you see a publisher error, reconnect and retry before clearing storage.

### Update feeds & build floor

A web or PLC document can include a service like the following in its `service` array. Only raise the minimum when a working build is available to everyone who needs it.

```json
{
  "type": "AltoUpdates",
  "serviceEndpoint": "https://example.com/releases/updates.json",
  "minimumBuild": 50
}
```

The first supported HTTPS feed from the matching document takes precedence over `alto.update` for stable updates. Keep the addresses consistent. The highest valid `minimumBuild` in those service entries is the publisher’s floor. A check that learns this floor can refuse an older app. Offline devices may learn about it later.

The manifest’s `alto.minimumBuild` applies as a copy runs that release. Use increasing integer builds across all channels. [Publish a feed and test an update](#/distribute).

### Unsigned & URL apps

| Source | What identifies the copy | How changes arrive |
| --- | --- | --- |
| Unsigned `.wbn` embedded on a site | The bundle URL on the parent’s origin, without query or fragment | The site serves different bytes at that URL |
| A remote web app | The normalized base URL on a public HTTPS site | The remote site serves its own paths |

A remote base ends in `/`. A last segment containing a dot is treated as a filename. For example, `https://example.com/pad/index.html` identifies `https://example.com/pad/`. Don’t rely on query strings to separate installations. Plan for cross-origin fetches without the visitor’s site cookies.

Neither source has a publisher signature. Use a different path for a different unsigned app. [Choose the right embed source](#/embed-options/pick-a-source).

## Origins

A site at `https://news.example.com` and a site at `https://tools.example.com` get separate local copies even if both embed the very same bundle. Changing the port on localhost also changes the copy. This is often why an app that saved something yesterday looks empty in a different test environment.

A local copy can still connect to the same **hosted file** if the host and permissions allow it. The browser origin describes local storage. The file’s host and membership determine access to that file.

### Hostname structure

In production an app usually runs at `https://<label>.apps.auiusercontent.com`. The local sandbox uses `localhost`. App labels are 52 lowercase base32 characters. Reserved services have distinct names.

| Name before the suffix | What runs there |
| --- | --- |
| `<label>` | The app’s service worker, bundle and browser storage for one copy |
| `appos-keep` | A separate store for a site’s salt |
| `<label>-companion` | An optional separate origin for code such as editor extensions |
| `<label>-sealed` | An experimental copy that reaches no server. A second copy open at once gets `-sealed1`, and so on. |

### Unsalted origins

An embed with no salt derives its label from the app ID and the **immediate** parent origin. That includes the port. If an Alto app embeds another, the outer app is the inner app’s parent. Unsigned and remote sources use this form.

Use [`copyOrigin`](#/shell-loader/copyorigin) to compute the expected origin. Pass a signed app’s DID, an unsigned bundle URL or a remote source. For a signed app on a website without a salt, [`alto origin`](#/release-commands/origin) can also print it.

### Salted origins

Alto’s shell uses a salt for signed apps. Sites can opt in by passing `salt` to the [Shell API](#/shell-api). Keep the same value between visits. A different salt can mean a different local copy even with the same app and parent.

The parent derives a value for that app and sends it to the sandbox during boot. It keeps the site’s salt to itself. An origin proof at `/__alto/proof` can identify a signed app on a salted copy. Other copies can return 404. A proof doesn’t establish a person’s membership in a hosted file.

### Backup salt origin (`appos-keep`)

Alto saves a salt locally and asks the separate keep origin to remember it. `alto:keep-salt` and `alto:salt` are the request and answer. A site can use [`keepSalt`](#/shell-loader/copyorigin) to recover an existing value if the browser retained it. It can’t recover deleted files or browser data.

### Sealed origins

A site can ask for an app that reaches no server (`unstable_network`). It then runs on a sealed origin with storage of its own. Every answer there carries `Connection-Allowlist: (response-origin)`, a policy against framing its own pages and one against opening windows. The boot page takes only `alto:open`, `alto:load`, `alto:load-url` and `alto:erase` there. It runs nothing until it has seen the browser enforce the header. Otherwise it replies with `alto:error` and code `network-not-limited`, or `network-not-checked` if it couldn’t check, for example offline. It can’t read a publisher’s DID document there, so the parent sends it as `publisher` with `alto:open` and `alto:load`. There is no companion, proof or quick open.

### Companion origins

A companion has its own origin and storage. The owning page can give it read-only access to the verified app bundle. It doesn’t inherit the app’s bridge to the shell. This is a specialized runtime feature. Use [normal embedding](#/shell-api) to show another Alto app.

### Parent frame policy

The sandbox checks the browser-reported parent origin and the app’s label for that parent. Use HTTPS. For local development the parent can use HTTP on `localhost` or `127.0.0.1`. A nested app can frame an app of its own. An app origin opened as a top-level page can’t do this.

Opaque origins, including a local `file:` page, can fail with `refused-parent`. Serve the parent through a local development server and let `@alto-os/shell` create or manage the application frame.

## Boot and storage

These are diagnostic details for shell authors. The identifiers below can change during the developer preview. Use [the loader](#/shell-loader/loadapp) to manage them. [Frame messages](#/frame-protocol) cover the application after launch.

### Opening a copy

1. A stored copy can open directly. If it can’t, `alto:empty` tells the parent to take the normal boot path. Its `reason` is `none`, `missing`, `unverified`, `other-build`, `unreadable` or `parent`. After four in a row the parent stops and shows an error.
2. The boot page announces `alto:ready` and its boot version. The parent can send `alto:prepare` to start preliminary work while a download runs.
3. The parent chooses a source. The sandbox checks it and replies `alto:loaded`. The parent can acknowledge with `alto:loaded:reply` before navigation. A refusal returns `alto:error` with a code and message. A parent that puts `goes: true` in its reply offers to open the app’s page itself. In Chrome the boot page then sends `alto:go` with the page’s `url` in place of navigating, and the parent opens it in a new window of the frame. That way, Back never leads to the boot page. Open only a `url` on the app’s own origin, and only once after each `alto:loaded`.
4. The app document takes over. Its first paint and the availability of its data are separate events.

| Parent request | What the boot page opens |
| --- | --- |
| `alto:open` | A specific stored bundle. `alto:need-bundle` asks for bytes if the stored copy can’t satisfy the request. |
| `alto:load` | The supplied signed bundle |
| `alto:load-range` | A signed bundle at a URL. The shell can read its header and manifest while the rest arrives. |
| `alto:load-url` | An unsigned bundle supplied with its same-origin URL |
| `alto:remote` | An app served by a web origin |

The app’s frame needs a service worker to serve its files. If the browser hides the API or denies registration, the boot page replies with `alto:error` and code `service-worker-unavailable`. Open the embedding page in a regular browser window. Sending the bundle again won’t help.

A browser can also refuse the frame all storage, as some do when third-party cookies are blocked. The code is then `storage-blocked`, and the message says how to allow it.

Alto reserves `appos-files` and `appos-scripts` for checked files and scripts, `appos-boot` for the boot page and fonts, `appos-companion` for the companion page and its scripts, and `appos-meta` for a copy of the app’s metadata. Choose a different name for your app’s cache.

In app pages, their own frames and companion pages, `caches.keys()` skips these caches. `caches.match()` skips them even when you pass a reserved `cacheName`. For any reserved name, `caches.has()` and `caches.delete()` return `false`, and `caches.open()` rejects with `SecurityError`.

Alto also keeps an IndexedDB database, `appos-sandbox`, with its record of the copy and the files of an unsigned app. In the same pages, `indexedDB.databases()` leaves it out. `indexedDB.open()` and `indexedDB.deleteDatabase()` still accept the name, so choose a different one for your app’s database. A web worker still sees this database and the caches.

For a streamed open, the boot page can send `alto:stream-range` to its service worker. `alto:stream-ended` and `alto:stream-report` let the app page collect the result. `alto:gone` can trigger an update check if the server no longer has the requested build.

### An error before the first paint

A blank frame can still be loading. After a startup error, the page sends `alto:loading` to its service worker with a `MessageChannel` port. The message has no other fields. The worker replies on the port with a boolean indicating whether it’s still reading a file for this page. This internal check covers requests to the app’s own origin that pass through the worker.

The page checks its other requests itself before it sends [`alto:blank`](#/frame-protocol/session-and-lifecycle) to the shell. There’s no SDK method for either message. [Debug a blank screen](#/debug-an-app/the-screen-is-blank).

### A request for the app’s server

The service worker hands a request for one of the app’s server routes to the page with [`alto:server-fetch`](#/frame-protocol/backend-and-live-files).

When an `EventSource` stream from such a route ends, the service worker tells the page the ID of the last event in `alto:last-event-id`, with `source` for the `EventSource` it belongs to and `id`. Chrome hides that ID from the service worker, so the page adds it to the next request as the `Last-Event-ID` header. Your server can then go on where it stopped. The sandbox handles this message by itself, and apps never need it.

### A slow file or answer

Firefox stops a service worker 30 seconds after its last event, or after 60 seconds if one is still open, even in the middle of a file. While the worker reads or sends something the app waits for, or loads the rest of a newly opened bundle, it sends `alto:keep-alive` to pages on its own origin every 15 seconds. The page’s script sends it back, which counts as an event. A companion origin has its own worker and its pages answer that worker, including the page that opens the companion.

Startup scripts can delay delivery of the worker’s messages until `DOMContentLoaded`. In Firefox, only app pages send `alto:keep-alive` every 15 seconds without being asked until then. A companion page calls `navigator.serviceWorker.startMessages()` so it can answer its worker while startup scripts load. The message has no other fields. An app that listens to its service worker can ignore it.

### Download a file from an app

Use a regular link such as `<a href="/sample.txt" download="notes.txt">Save notes</a>`. Include `sample.txt` in the bundle or serve it from the app. A filename in `Content-Disposition` takes precedence over the one in the link.

Click the link to test it. The browser’s **Save link as** command can skip the page script. For a file the app generates in memory, give the link a `blob:` URL and set `download` to the suggested filename. Chrome’s `showSaveFilePicker()`, `showOpenFilePicker()` and `showDirectoryPicker()` aren’t there in an app’s frame, so save with such a link and open files with `<input type="file">`.

In Safari and Firefox the file arrives through a hidden frame in the page. If your app sets a content security policy, allow `'self'` in `frame-src`. A policy that refuses the frame doesn’t stop the download, but both browsers then end the app’s other requests, such as an upload or a streamed answer.

If you’re tracing a download, the sandbox handles these messages for you.

- `alto:save-file` asks the service worker to read a file at an HTTP or HTTPS address on the app’s origin. It follows up to five redirects from the app’s server. The reply contains a `Blob` and an optional filename, or an error.
- In browsers that need an attachment URL, `alto:hand-over` gives the worker the bytes and filename. The worker returns an ID. The hidden frame requests `/__alto/handed/<id>`, or the page itself does if the app’s policy refuses the frame. The page waits for `alto:handed` before starting another download. The reply means the worker served or released the file. It can’t tell you whether someone saved it.

### Updates and removal

`alto:stage` asks the sandbox to check an update and optionally store it. `alto:staged` reports the version, build when available and whether it was applied. It doesn’t replace the current document. [Stage an update](#/shell-loader/stageapp).

`alto:erase` removes the parent’s local copy. A dedicated removal page can report `alto:erase-step` progress. `alto:erased` confirms completion. When someone signs out of Alto, `alto:erase-own` asks that page to clear what the app keeps on the device for a person alone, up to the time in `before`. The app doesn’t open for it. `alto:erase-ended` is for a sign-in that ended without a sign-out. Copies of what files have go at once. Everything else the app keeps for that person, such as a draft or commands a file hasn’t answered yet, stays for a day from when it was written and goes then. What was written after `before` stays, as with `alto:erase-own`; with `since`, what was written after that. The removal page’s `alto:ready` lists the messages it takes in `takes`. Send `alto:erase-ended` only to a page that lists it, because an older page would remove all of it at once. `alto:erase-unsent` removes what pages of one `file` kept there that the file doesn’t have yet, and tells open pages to keep nothing more of it. `alto:erase-unsent-until` removes only what was kept there up to the time in `before`, and its `alto:erased` says in `kept` whether anything newer stays. Send it only to a page that lists it in `takes`. All of them answer with `alto:erased` or `alto:error`. `alto:unsent` removes nothing: it asks which of the live files in `files` have such things kept, and `alto:unsent-kept` answers with those `files`. Alto uses it to name them to a person before they sign out. An older sandbox may not answer, so use a time limit. Deleting local app data is separate from [moving a file to Trash](#/copies-and-trash).

### Moving local data

A change in app identity normally starts a new copy. For a verified identity move or a change in how the runtime names origins, the shell can coordinate a transfer. This is an internal migration, unavailable to ordinary app code.

- `alto:carry` starts the transfer. The old page sends `alto:carry-ready`. The two copies use `alto:carry-out` to request and return data. The service worker can count other open pages with `alto:open-pages`.
- After checking the imported data, the destination sends `alto:carry-done`. The old page confirms with `alto:carry-noted`. The shell receives `alto:carried` with counts.
- `alto:carry-busy` means another page may still be using the copy. Close other tabs with that app and retry. `alto:carry-refused` and `alto:carry-failed` signal refusal or failure. Keep existing data until you’ve checked the destination.

### Companion lifecycle

`alto:companion-hello` and `alto:companion-bundle` coordinate the app and companion. `alto:companion-allow` and `alto:companion-pin` tie a companion page to the selected build. `alto:companion-erase` and `alto:companion-erased` coordinate removal.

## Reserved paths

Keep these paths out of app routes. The sandbox handles the entire `/__alto/` prefix. A network trace can show the following requests during opening, downloads, updates and removal.

| Path | Purpose |
| --- | --- |
| `/__alto/boot.html` | Start or check a copy |
| `/__alto/boot-hash.txt` | Identify the boot script for the sandbox’s content security policy |
| `/__alto/sw.js` | Register the service worker |
| `/__appos/sw.js` | Retire a worker registered under the earlier name |
| `/__alto/open` | Open a stored app directly |
| `/__alto/proof` | Read an origin proof when available |
| `/__alto/warm` | Warm a connection. A 204 response is expected. |
| `/__alto/handed/` | Serve an attachment once by ID. An unused ID expires after ten seconds. |
| `/__alto/not-saved` | Signal a failed download to the browser. Check the app’s console for the original path and error. |
| `/__alto/assets/` and `/__alto/fonts/` | Sandbox scripts and fonts |
| `/__alto/probe.js` | Ask in a worker whether a sealed origin is kept from other servers |
| `/__alto/companion` and `/__alto/companion-relay.js` | Start a companion and forward its bundle |
| `/__alto/carry.html` | Transfer a copy’s data during a move |
| `/__alto/erase.html` and `/__alto/clear` | Remove a copy and clear site data |

In Firefox, a trace also shows a 404 for a companion page from its second opening on, and for an app that deleted its own stored copy and reloads. Both still load. Once a service worker passes a request on, Firefox sends the same headers for a page and for a download. The 404 keeps such a download from saving the page.
