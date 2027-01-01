# Copies, updates and the loader

The same signed app on two websites gets two local copies. A website can inspect the bundle, find the copy’s origin and check an update without replacing a running frame. Most integrations only need [`AltoApp` or `embedApp`](01-shell-api.md).

| Task | Function |
| --- | --- |
| Inspect a file without opening it | [`loadBundle`](#loadbundle) |
| Find the frame’s origin | [`copyOrigin`](#copyorigin) and [`keepSalt`](#copyorigin) |
| Check or apply a signed update | [`stageApp`](#stageapp) |
| Refresh the publisher record | [`checkKeys`](#trust) |
| Build a custom shell | [`loadApp`](#loadapp) |
| Show one app inside another | [`unstable_serveEmbeds`](#experimental-one-app-inside-another) (experimental) |
| Sign in through a compatible file host | [`unstable_dbatBroker`](#experimental-sign-in) (experimental) |

If your site sets a Content Security Policy, [allow the frame and bundle hosts](#/embed-options/keep-copies-separate). For `did:web` or `did:plc`, include the publisher’s key directory in the page’s connection policy. An app that opens online can still fail the next time you open it offline.

## loadBundle

`await loadBundle(src, signal?, fetcher?)` from `@alto-os/shell` or `@alto-os/shell/loader` reads a bundle without running its code. Supply a URL, string, `ArrayBuffer` or `Uint8Array`, an optional abort signal and a fetch implementation. A remote web app isn’t a bundle. An unsigned bundle requires a URL on this page’s origin.

```js
import { copyOrigin, loadBundle } from "@alto-os/shell";

const bundle = await loadBundle("/hello.wbn");
const origin = await copyOrigin(bundle.id);
console.log(bundle.name, bundle.signed, origin);
```

The result is a `LoadedBundle`. Import the type from `@alto-os/shell/loader`.

| Field | Meaning |
| --- | --- |
| `bytes` | The whole file as an `ArrayBuffer` |
| `id`, `signed` | A signed app’s DID or an unsigned app’s URL, and whether the bundle was signed |
| `name`, `icon?` | Display name and optional icon data URL |
| `permissions?`, `release?` | Declared frame permissions and release metadata, when available |
| `hash` | SHA-256 of the whole file, in hex. Used for storage. |
| `build` | For a signed bundle, the build hash from the release feed (SHA-256 of the integrity section). For an unsigned bundle, SHA-512 of the file. Both are hex. |

For a signed URL, use `bundle.build` as `BundleUrl.hash`. The loader’s `bundle.hash` identifies the whole file, and `bundle.release?.build` is the integer release number from the manifest. The page checks a signed bundle’s signatures and supported identity format. The sandbox still has to accept the app before it runs, including checking publisher keys where necessary.

## copyOrigin

`await copyOrigin(app, { parent, sandbox, salt })` returns the origin string to expect for this copy. All options are optional.

- Pass the **DID** for a signed bundle, the **bundle URL** for an unsigned one, or `{ remote: url }` for a web app. An unsigned URL’s query and fragment don’t distinguish copies.
- `parent` defaults to the current page’s origin. Scheme, host and port matter.
- `sandbox` is an origin template. `DEFAULT_SANDBOX` is `https://{key}.apps.auiusercontent.com`. A page already running in an Alto sandbox uses its own sandbox service by default.
- A signed copy can also use `salt`. Pass the same value when embedding, staging and calculating origins. Other apps ignore it.
- An embed with `unstable_network` runs at another origin, which `copyOrigin` doesn’t return. Use `app.origin` from `onVerified`.

`await keepSalt(fresh?, options?)` retrieves the value kept by the sandbox for this page’s origin or creates one. Usually call it with no arguments. Keep the result on your site and call it again if that value goes missing. A browser can also clear the sandbox’s storage.

`KeepSaltOptions` accepts `sandbox`. If you supply `fresh`, use 32 random bytes encoded as 43 base64url characters. An existing value at the sandbox takes precedence. Changing the salt can leave earlier local data in another copy.

## stageApp

Use `await stageApp(src, options?)` from `@alto-os/shell` for a [signed update](#/distribute). It accepts the same sources as `loadBundle`. `StageOptions` has `sandbox`, `salt`, `trustStore` and `apply`. Match the running embed’s settings. It doesn’t update an embed with `unstable_network`, which reads a new release from `src` the next time it opens.

1. Check `bundle.signed` and `bundle.id` from [`loadBundle`](#loadbundle) against the app you expect. `stageApp` takes its identity from the candidate and has no `did` option. Call with `apply` omitted to check the candidate.
2. When ready, pass `apply: true` to store the accepted update for the next open. Use the same bytes for both calls if the URL can change.
3. Read `{ version, build?, applied }`. The version is the release label, and `build` here is the optional release number. Expect `applied: false` for a check alone.

The update must pass install checks and have a higher build than the one the copy holds. A rejection leaves the app running. Expect `not-newer` if the candidate repeats an installed build. Applying an update stores it for this copy. The next online open still reads `src`. Point it at the new release or a later one to avoid a `rollback` error. [Example with a signed app](#/embed-options/update-a-signed-app).

## Trust

By default the site stores its records in localStorage, with an in-memory fallback. To supply a `TrustStore`, implement `get(copy)` and `set(copy, record)`. Both may be asynchronous. `copy` is the copy’s origin. Return the string unchanged, or `null` or `undefined` when missing. Keep these records on your site’s side. Losing one makes the next open check the identity again.

A `Trust` record can include `identity` and `highest`, the release used for update checks. `VerifiedIdentity` identifies the app, its method, the signers, permitted keys and verification time. Let the package handle records for normal embeds. With `unstable_network`, version 0.0.14 and later refuse an app whose publisher withdrew its key in an embed that is already open. With 0.0.13, reload the page.

A custom shell can call `await checkKeys(trust)`. The `KeysCheck` result is one of the following.

- `{ revoked: true, message }` means the publisher check rejected the existing identity. Stop using the affected copy.
- `{ revoked: false, identity }` contains a refreshed record.
- `{ revoked: false }` gives no new evidence. This includes a recent check, an offline page and an unreachable publisher. Keep the original verification time.

## loadApp

Use `loadApp(iframe, options)` from `@alto-os/shell/loader` when building a shell. It returns a `LoadedApp` immediately. The loader manages boot and navigation. Your code is responsible for prompts, services, loading and error UI.

```js
import { loadApp } from "@alto-os/shell/loader";

export function show(iframe, status) {
  const frame = loadApp(iframe, {
    bundle: { url: "/hello.wbn" },
    onPainted(app) { status.textContent = app.name; },
    onError(error) { status.textContent = "Could not start. " + error.code; },
  });
  return () => frame.destroy();
}
```

`LoadOptions.bundle` is an `AppSource`. Pick one form.

| Form | Purpose |
| --- | --- |
| `{ url, did?, hash? }` | A `BundleUrl`. For a signed release, pin the DID. Use `hash` for a URL serving a single build. |
| `{ bytes, did? }` | A signed bundle as `Uint8Array` or `ArrayBuffer` |
| `{ remote, start? }` | A web app with an HTTPS base URL without a query. `start` defaults to the normalized URL’s pathname. It can include a query or fragment and must begin with `/` even when you set `path`. |

Other `LoadOptions` are optional.

| Option | Meaning |
| --- | --- |
| `path` | Initial route, optionally with a query or fragment. Defaults to the app’s start page. For a remote app, `path` overrides `bundle.start`. |
| `trustStore`, `sandbox`, `salt`, `colorScheme` | Same as [embed options](01-shell-api.md#fixed-options) |
| `fetcher` | A replacement for `fetch`. The bundle URL should work without cookies. |
| `allow` | The iframe policy as a string or a function of the declared frame permissions. Leave the default unless you manage browser features. |
| `bootTimeoutMs`, `bootTries` | Time waiting for a response while visible (default 15,000 ms) and attempts (default 1) |
| `onReady(app)`, `onPainted(app)` | App identified, then ready to show |
| `onError(error)`, `onLocation(path)`, `onUnload()` | Load error, route change and a chance to close resources for the previous page |
| `onMessage(type, data, event, post)` | App requests the loader doesn’t handle. Validate each request before acting. Use `post` for a reply. |
| `openExternal(url)` | Open the link immediately and return whether it opened. If you pass it to a parent, return a promise that resolves to `{ error, message }` on refusal or nothing on success. By default the loader allows external HTTPS links without embedded credentials. |

Read `frame.origin` (initially empty) and `frame.app` (initially undefined). Use `navigate(path)` for app navigation, `reboot(path?)` for a reload, `setColorScheme(next)` to update the theme and `post(message, transfer?)` for app messages. Call `recheckAllow()` after withdrawing a feature. The frame can reload. Use `erase()` and `destroy()` as for [`embedApp`](01-shell-api.md#embedapp).

## Experimental: one app inside another

A custom shell built on `loadApp` can answer an app’s `alto.embed`. This interface can change. Your page draws the second app’s frame over the first, so the first can’t read or cover the second.

```js
import { unstable_serveEmbeds } from "@alto-os/shell/embeds";

const embeds = unstable_serveEmbeds(iframe, { did, name }, message => frame.post(message), {
  find: async did => installed.get(did) ?? null,
  mount(box, app, path, embed, { loaded, fail }) {
    // Put an iframe in box, run app at path with loadApp, then call loaded(true).
    return () => { /* Stop it. */ };
  },
  report: message => console.warn(message),
});
```

- Hand it the app’s `alto:embed`, `alto:embed-end`, `alto:embed-data` and `alto:selection` messages from `onMessage` with `embeds.handle(data)`. Call `embeds.reset()` in `onUnload` and `embeds.dispose()` when the frame goes.
- `find` returns an app with the `embeddable` paths from its **verified** manifest. Other paths are refused.
- Without `embed.role`, the page runs with the person’s full access inside another app. Give its frame only the permissions the person gave that app, without the clipboard.
- When `embed.role` is `"viewer"`, hold every call of that frame to what a viewer may do.
- Don’t serve embeds for a frame you mounted this way. A shown page shows no other app.
- Both modules add a `<style>` element. A Content Security Policy has to allow it.
- Without `openFile`, an app’s `alto.embedFile` shows a refusal.

The module exports three types for this, all experimental:

| Type | What it describes |
| --- | --- |
| `EmbedShell` | The last argument of `unstable_serveEmbeds`, what your page does for it. `find`, `mount` and `report` are required. `openFile` shows files, `slot` shows screens, and `pictures` says which files are small pictures, with a limit of their own. |
| `EmbedOf` | The `embed` that `mount` and `openFile` get. `by` is the app that shows the page, `selection` is what’s selected there, and `onSize` takes the page’s height. `role` and `screen` limit what the page may do. |
| `ScreenApp` | An installed app, as the code for screens knows it: its `id`, `bundleId`, `name` and the `screens` from its **verified** manifest. Keep `id` the same through updates, and give each new installation another `install`. |

`unstable_dataSlot(host)` from `@alto-os/shell/screens` makes the shell’s `slot`, which shows an entry in the screen another app declares for it. `ScreenHost` lists what it needs from your page. Your page enforces the rest:

- Drop an `alto:answer` from an edit screen unless your page itself knows that the person pressed in that frame. `unstable_dataSlot` doesn’t drop it for you. A view screen never answers.
- Pass `pressed` to `embed.screen.message(data, post, pressed)` only from what your page knows, never from the message. Use `true` once for each press in that frame, `false` for none and `"unknown"` where the browser can’t tell.
- Set `slot` only for showing apps you trust, by exact DID. They place the screen and receive its answers.
- If `embed.screen.file` names a file, run the frame on exactly that file or call `fail`.
- Limit a screen with `role: "viewer"` to the methods its manifest lists, on its own file. Don’t give it a list of the app’s other files or a token for another host.
- Ask `embed.screen.current()` before starting and after every wait. Stop when it returns `false`.
- If `embed.screen.handled` is set, give the frame no file and refuse every call.

## Experimental sign-in

`unstable_dbatBroker(options)` connects a site to a compatible Alto file host’s sign-in service. This interface can change. A basic embed, including a local counter or your own AI service, doesn’t require it.

`DbatBrokerOptions` requires the `host` origin, a `clientId` URL on your site serving client metadata and an exact registered `redirectUri`. `framePath` optionally restricts the broker path. Pass the returned `DbatBroker` as `unstable_dbat` to the embed.

For example, a site at `https://desk.example` could serve this public JSON document at `/oauth-client.json`. Substitute your site’s actual origin in both URLs. The host reads this document and shows the name when it asks for consent.

```json
{
  "client_id": "https://desk.example/oauth-client.json",
  "client_name": "Front desk",
  "redirect_uris": ["https://desk.example/apps"]
}
```

Set `clientId` to the full `client_id` URL, `redirectUri` to one of the listed URLs and `host` to the origin of the person’s Alto host. The app requests its own token from the host’s frame. Your page doesn’t need to hold it.

- On `onSignInRequired` (`login_required` or `consent_required`), offer a button. Calling `signIn()` from a click navigates the whole tab. Save work first and mount the broker again on return.
- `onReady` signals that the host can serve requests. Some browsers, including Safari, can require a tap for storage access. The broker can display its own bar at the bottom of the page. If you supply `onAllowNeeded`, show its `frame` with its own Allow button fully visible while needed.
- If your page also shows files without opening them (a preview, a card), pass `shows(frame)`: answer `"viewer"` for a frame that only shows a file and `null` for an app’s own frame. The host then runs that frame’s calls as a viewer’s at most. Answer `"viewer"` for a window you don’t know. With `shows`, the host gives a frame a token only while that frame is on the page. On a host that doesn’t support `shows` yet, it has no effect: every frame gets a full token.
- Call `destroy()` when the site is done with the broker. Don’t rely on a particular host supporting this flow.
