# Configure an embedded app

When you [embed an app](../03-embed-an-app.md), your page becomes its **shell**. It chooses the bundle, shows the frame, handles permissions and can provide AI. A **host** is something else: it keeps files and runs their backends.

For an option by name, see the [Shell API](#/shell-api), [loader](#/shell-loader) and [shell services](#/shell-services) references.

## Pick a source

| `src` | How the app is identified |
| --- | --- |
| `"/apps/hello.wbn"`, unsigned | The URL on your site, without query or fragment. Serve it from the same origin as the surrounding page. |
| URL of a signed `.wbn` | The signing identity. Use `did` to require the app you expect. [Serve a signed bundle](../03-embed-an-app.md#serve-a-signed-bundle). |
| `ArrayBuffer` or `Uint8Array` | A signed bundle in memory. An unsigned bundle needs a URL. |
| `{ remote: "https://example.com/app/" }` | The app served by that site. It must link a web app manifest. The sandbox fetches without site cookies. See the server settings below. |

Use HTTPS for the outer page. In development, `http://localhost` and `http://127.0.0.1` work. Even a port change gives the site a different origin and a different copy of the app.

**For a remote app**, point `remote` at a public HTTPS address on port 443. Serve the page, manifest, icons and assets with `Access-Control-Allow-Origin: *`. The page and sandbox both read these files. Redirects must stay on the same origin.

## See what loaded

In the [front desk example](../03-embed-an-app.md#4-show-it), put a status line outside the frame. In `Desk`, add a second state variable after `useState(false)`.

```jsx
const [status, setStatus] = useState("Checking the app…");
```

Add `<p role="status">{status}</p>` above `<AltoApp>`. Give `<AltoApp>` these props, replacing the old `onError`.

```jsx
onVerified={app => setStatus("Starting " + app.name + "…")}
onLoad={app => setStatus(app.name + " is ready.")}
onError={error => setStatus("Could not open the counter. " + error.code)}
```

Refresh. You should see **Guest counter is ready.** Change `src` to a missing file and the status should show an error even though the frame is blank.

- `onVerified` means your page has checked the bundle. The sandbox still has to open it. `app.signed` distinguishes signed and unsigned sources.
- `onLoad` means the frame is ready to show. Any data the app needs can still be loading.
- `onError` receives an `EmbedError` with a code and message. For `wrong-app`, check the expected identity and what the URL serves before trying again.
- `onLog` receives entries with `level`, `text` and `time`. Treat them as private and untrusted. Show a short message to visitors instead of raw exception details.

`colorScheme` can be `"light"`, `"dark"` or `"system"`. Inside the app, use `prefers-color-scheme` and CSS `color-scheme`. Your page can’t style individual elements inside the frame.

## Pass data to the app

Pass `data` to `<AltoApp>` or `embedApp` (experimental). Give it at most 64 KB of JSON. Only share data you trust the app to see.

```jsx
<AltoApp src="/candidate.wbn" data={candidate} onHeight={setHeight} style={{ height }} />
```

Inside the app, call [`alto.onData`](#/app-sdk/receive-data) as the script starts. The first value arrives before the app’s first paint. Change `data` to replace the whole value. The app keeps running.

The app reports its content height to `onHeight` in CSS pixels. Let the body fit its contents so the frame can shrink too. A body with `min-height: 100vh` reports its initial height. A change that just follows the frame’s height is reported once, after 0.1 seconds of quiet, and further ones are skipped. Its margins can still make the page scroll. [Try it without React](#/without-react).

To hear which week the person picks, pass `onAnswer` to the embed (experimental). The app can call [`alto.answer({ week: 2 })`](#/app-sdk/send-an-answer) from a button click. Each answer replaces the previous one, up to 64 KB of JSON. Check its shape and treat it as content, never an instruction or an action.

## Reuse one screen

[Try Mail](#/screens). Inbox requests a reply with a thread ID. Mail’s adapter chooses its editor page, binds a save to the draft and returns a promise for the outcome. Save one draft and cancel the other.

In the workspace, [the shell](#/shell-api/choose-a-screen) opens `/reply.html` with the message and `canSave` in `data`. Mail [checks the input](#/app-sdk/receive-data) and shows Save when `canSave` is true. For read-only access, Inbox also removes the `writeBody` tool and keeps `finishReply` for cancellation. Open **View reply request** and turn off saving for one editor. Its unsaved text stays in place and the other editor can still save. The saved list is a separate page that takes only summaries.

The Code tab and download use published packages. They read the page request once through a site tool called `readView`.

## Handle permissions

A website can grant `ai` and `clipboard`. The default embed has no Alto file, LiveWorker or voice service. Inside your app, use `await alto.onSite()` to recognize a website embed. For features such as dictation, show your own controls on the website or offer a way to open the app in Alto.

| Setting | What happens |
| --- | --- |
| `"denied"` | The request is refused. The app can keep running. |
| `"prompt"` or omitted | The React component asks when needed. Plain `embedApp` needs an `onPermissionRequest` callback or the request is denied. |
| `"granted"` | The site allows it. The service or browser must still support the request. |

With a custom prompt, `onPermissionRequest({ capability, app })` returns a boolean or a promise of one. Name the app and say what it wants. An answer lasts for this embed and can be requested again after a reload.

- **AI** also needs `services.ai`. [Try it without a key](02-provide-ai.md).
- **Clipboard** needs `clipboard-read` in the app’s `alto.permissions`. A new grant can require the app to restart before the browser will allow reading.

## Update or remove a frame

The React component updates the theme, data, services and callbacks without reloading the app. Taking away clipboard access or changing `src`, `did`, `sandbox`, `salt` or `unstable_network` can start it again.

With `embedApp(iframe, options)`, keep the returned handle.

- `handle.update(options)` replaces the live settings. Pass all the settings you still want, including callbacks.
- `handle.destroy()` stops pending calls, removes listeners and blanks the frame. Use it on unmount.
- `await handle.erase()` clears this site’s local copy and its stored data. Ask for confirmation first. It doesn’t remove a hosted file.

## Update a signed app

If you manage the website, publish the new bundle at a new URL. On the next visit, pass that URL as `src` and keep the same expected `did`. Leave the site origin, sandbox and salt unchanged so you open the same copy. Use a higher build number. Visitors don’t need an Alto update feed.

**Want to check an update while someone is using the app?** Use [`stageApp`](#/shell-loader/stageapp). For example, this function checks an update for a signed counter using the default sandbox and trust store. Pass the same `did` and optional `salt` as the embed. Get the expected ID from your release records.

```js
import { loadBundle, stageApp } from "@alto-os/shell";

async function prepareUpdate(url, did, salt) {
  const next = await loadBundle(url);
  if (!next.signed || next.id !== did) throw new Error("Wrong app");
  const checked = await stageApp(next.bytes, { salt });
  return {
    version: checked.version,
    build: checked.build,
    apply: () => stageApp(next.bytes, { salt, apply: true }),
  };
}
```

1. Call `const update = await prepareUpdate(url, did, salt)`. Show `update.version` and `update.build`. If the check fails, leave the current app running.
2. When ready, call `await update.apply()`. Check for `applied: true`. This stores the checked bytes. The running frame stays on its original version.
3. **For the next open, use the new URL.** An online embed still reads `src`. If it serves build 1 after you applied build 3, the loader can report `rollback`. In `onLoad`, check [`app.release?.build`](#/shell-api) to confirm the build that opened.

## Keep copies separate

The sandbox gives each app a separate origin for the surrounding site. For a signed app, `await keepSalt()` from `@alto-os/shell` can give the page a stable private value for `salt`. Changing it starts a fresh copy. Don’t create a new salt on every render.

If your page sends a Content-Security-Policy, let it show the sandbox’s frames.

```text
frame-src https://*.apps.auiusercontent.com
```

Without it, `onError` gets `no-sandbox` at once, with the address to add.

A policy that also limits `connect-src` or `default-src` has to allow the address the bundle comes from, and any it redirects to. For a bundle on your own site that is `'self'`. A `did:web` app also needs its publisher’s domain, and a `did:plc` app `https://plc.directory`. Without it the app still opens while online, but not offline, and your page can’t check the publisher’s keys. `onError` isn’t called for this while the app opens. The browser’s console shows the blocked request.

If you add your own messages, check both the sending frame and its [expected origin](#/shell-loader/copyorigin).

### What the site and app can see

Your page can read the bundle, the app’s requests to your services and its console messages. If it provides AI, it can read the prompt and tools and choose the response. Tell visitors which service receives their words. Keep provider credentials on the server.

The app can read its own data and the responses you send. It can’t read your page’s DOM, cookies or browser storage directly. Your page can’t read the app’s own storage directly either. The app can still open links and offer downloads. [How sandbox origins work](#/spec/origins).

## Collect errors deliberately

Without `forwardErrors` `@alto-os/shell` doesn’t forward app error reports to your server. To receive them, give it an endpoint on your site. Check the body with `readErrorReports` from `@alto-os/shell/server`. Limit request size and rate, and treat the claimed app ID and messages as input from the browser.

Reports are batched and may arrive twice or be lost when a page closes. Keep sensitive page contents out of errors. See the [error reports example](#/error-reports).
