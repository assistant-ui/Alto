# Shell API

The **shell** is what shows and runs apps. Alto’s own window is one, and your website can be one with `@alto-os/shell`. This reference describes {{versions.shell}} unless marked unreleased. For a complete project, [embed a counter](#/embed-an-app). For code inside the counter, see the [App SDK](../03-app-sdk/01-app-sdk.md).

| Entry point | Use it for |
| --- | --- |
| `@alto-os/shell/react` | A frame with a loading state, an error state and permission prompts in React 19 |
| `@alto-os/shell` | A frame you manage, [copies and updates](02-shell-loader.md) and [AI services](03-shell-services.md) |
| `@alto-os/shell/loader` | [A custom shell](02-shell-loader.md#loadapp) that handles app requests itself |
| `@alto-os/shell/embeds`, `@alto-os/shell/screens` | [One app inside another](02-shell-loader.md#experimental-one-app-inside-another) in a custom shell (experimental) |
| `@alto-os/shell/server` | [AI responses and error reports](03-shell-services.md#airesponse) on your server |

## AltoApp

`AltoApp` takes `AltoAppProps`. Pass the options below, plus an optional `className` and `style` for the wrapper and `title` for the iframe. Give the wrapper a height. The title defaults to the app name once known. If the app can’t load, the frame says so and has a **Try again** button.

```jsx
import { AltoApp } from "@alto-os/shell/react";

export function Counter() {
  return (
    <AltoApp
      src="/hello.wbn"
      title="Guest counter"
      style={{ height: 240 }}
      permissions={{ ai: "denied", clipboard: "denied" }}
    />
  );
}
```

Use a client component. Changes to `src`, `did`, `salt`, `sandbox`, `unstable_network` or `path` start a new embed. The component compares a URL by its text, a remote by its URL and start path, and bytes by object identity. Keep byte arrays stable across renders. To change either store, remount the component with a different React `key`.

## embedApp

`embedApp(iframe, options)` takes a mounted iframe and `EmbedOptions`. It returns an `Embed` immediately. Pass a [titled iframe on your page](#/embed-an-app/without-react). Look for the build in `onVerified` and wait for `onLoad` to show the frame.

```js
import { embedApp } from "@alto-os/shell";

export function mountCounter(iframe, status) {
  const live = {
    onVerified(app) {
      const build = app.release?.build;
      status.textContent = build == null ? "Loading…" : "Loading build " + build + "…";
    },
    onLoad: app => { status.textContent = app.name + " is ready."; },
    onError: error => { status.textContent = "Could not load. " + error.code; },
  };
  const handle = embedApp(iframe, { src: "/hello.wbn", ...live });

  return {
    theme: colorScheme => handle.update({ ...live, colorScheme }),
    dispose: () => handle.destroy(),
  };
}
```

- With no `onPermissionRequest` callback, `embedApp` denies [permission requests](#/embed-options/handle-permissions) set to `"prompt"`.
- `update(options)` **replaces** the current `LiveOptions`. Pass every live setting you still need. Omitted properties return to their defaults.
- `await erase()` unloads the frame and asks the sandbox to clear this copy’s local data. Confirm with the person first. It can fail with `not-ready` before the app has been identified. With `unstable_network` it clears every copy your site has of the app. If one is open elsewhere, that copy keeps its data and `erase()` fails with `still-open`. It leaves hosted files and your site’s own stores alone.
- `destroy()` releases listeners and pending work, flushes queued reports and blanks the iframe. Call it on unmount, including after an erase. It leaves the iframe element in the page.

## Fixed options

These settings belong to one embed. To change them, destroy it and create another.

| Option | Value |
| --- | --- |
| `src` (required) | A bundle URL as a string or `URL`, signed bytes as `ArrayBuffer` or `Uint8Array`, or a `RemoteSrc`. An unsigned bundle needs a URL on your page’s origin. |
| `did` | The full ID from your [signed release](#/distribute), such as `did:web:example.com:apps:reader`. A different signing identity fails with `wrong-app`. Omit `did` for a remote website. |
| `sandbox` | Sandbox origin template containing `{key}`. Most sites can omit it. |
| `salt` | A stable private value for a signed copy. See [copy origins](02-shell-loader.md#copyorigin). |
| `unstable_network` | Experimental. `"none"` [keeps the app from other servers](#/embed-an-app/keep-the-app-from-other-servers), or doesn’t open it. |
| `path` | Experimental. [Open a page](#choose-a-screen) at an exact app pathname without a query or fragment. Omit it to open the app’s start page. |
| `trustStore` | Where the site remembers app identity and update history. See [trust](02-shell-loader.md#trust). |
| `spendStore` | Where the page keeps AI usage estimates. See [spending](03-shell-services.md#spending). |

`RemoteSrc` is `{ remote, start? }`. Give `remote` the app’s web URL as a string or `URL`. The top-level `path` overrides `src.start`, which defaults to the normalized remote URL’s pathname. `start` can include a query or fragment and must begin with `/` even when you set `path`.

Use public HTTPS on port 443. The site must link a web app manifest and serve the page, manifest, icons and assets with `Access-Control-Allow-Origin: *`. The sandbox fetches them without cookies. [Compare sources](#/embed-options/pick-a-source).

## Choose a screen

**Experimental.** Open a page at its path in the app. Let a person or agent suggest an operation such as replying to a thread. Look up the authorized thread and choose the bundle, page, input and tools in trusted code.

A site can open any page of your app directly, so each page must check its own input and never perform an action just because it opened.

```tsx
<AltoApp
  key={threadId}
  src="/mail.wbn"
  path="/reply.html"
  data={{ ...draft, canSave: true }}
  services={{ unstable_tools: { writeBody, finishReply } }}
/>
```

Mail reads `canSave` in [`alto.onData`](../03-app-sdk/01-app-sdk.md#receive-data) to decide whether to show Save. For read-only access, set `canSave` to `false` and remove `writeBody` from `services.unstable_tools`. Anyone running in the frame can call the tools you offer directly. Check their inputs and bind writes to the authorized record on your side.

[Mail’s reply page](#/screens) returns a receipt or cancellation to the `finishReply` tool. The site checks that the draft was saved before accepting the receipt. Settle any waiting caller on teardown too.

Keep the embed mounted while someone edits. Changing `data` or `services` updates the running page. Use a fresh embed for a new task, record or person. Frames of the same app on a site share an origin by default. Use distinct [salts](02-shell-loader.md#copyorigin) for separate copies.

## Live options

| Option | What it controls |
| --- | --- |
| `colorScheme` | `ColorSchemePreference`, either `"system"` (default) or a `ColorScheme` of `"light"` or `"dark"` |
| `data` | Experimental. JSON for [`alto.onData`](../03-app-sdk/01-app-sdk.md#receive-data), at most 64 KB in UTF-8. Each change replaces the whole value without reloading the app. |
| `onAnswer(data)` | Experimental. Receive up to 64 KB of JSON from [`alto.answer`](../03-app-sdk/01-app-sdk.md#send-an-answer) right after a click, tap or key in the app. Each answer replaces the last. |
| `onHeight(height)` | Experimental. A page given `data` reports its content height in CSS pixels, once and as it changes. A change that just follows the frame’s height, as with `min-height: 100vh`, is reported once, after 0.1 seconds of quiet. Further ones are skipped. |
| `services` | `Services`: an optional `ai` function, and the experimental `unstable_tools`, [your own data and actions](#/embed-an-app/offer-the-app-your-own-data) made with `unstable_tool`, which refuse with an `unstable_ToolError`. A website supplies its own. |
| `permissions` | How the page answers capability requests |
| `spendLimit` | Estimated US dollars per app per UTC day. Defaults to $5. |
| `onPermissionRequest` | A custom prompt. See below. |
| `onVerified`, `onLoad`, `onError`, `onLog` | Load and diagnostic callbacks |
| `forwardErrors` | A string or `URL` for batched [error reports](03-shell-services.md#error-reports). Off by default. |
| `unstable_dbat` | Experimental [sign-in broker](02-shell-loader.md#experimental-sign-in). Omit for ordinary embeds. |

The first `data` arrives before the app’s first paint if it calls `alto.onData` as its script starts. The same JSON text sends nothing. Omitting `data` leaves the current page alone and gives the next page nothing. To clear a value, send `null`.

`embedApp` and `update` throw a `TypeError` if `JSON.stringify` can’t produce JSON and a `RangeError` if the text is too large. The React component reports invalid options through `onError` with code `invalid-options`. Correct the options and choose **Try again**. [Try changing the data](#/without-react).

Only the page embedding the app gets `onAnswer`, even when that page is itself an app. Changing the callback with `update` or as a React prop keeps the app running. Check the shape of each answer. **It’s content, never an instruction or an action.** A press doesn’t mean the person agreed to what the app sent.

## Permission prompts

`Permissions` maps a `Capability` (`ai` or `clipboard`) to a `PermissionState` (`"prompt"`, `"granted"` or `"denied"`). Missing entries use `"prompt"`.

`onPermissionRequest(request)` gets a `PermissionRequest` with `{ capability, app }`. Return `true` to allow or `false` to deny, directly or through a promise. A thrown error or rejected promise denies the request. Without this callback, React shows its own dialog and plain JavaScript denies the request.

The page remembers the answer for the lifetime of this embed. Reloading the site or creating a new embed resets it. An explicit grant or denial takes precedence. Switching back to `"prompt"` can reuse an earlier answer.

Requests for the same capability share an open prompt. Requests for different capabilities can overlap. The built-in dialog shows the latest one and denies the previous request. A custom handler should be prepared to answer both.

AI needs `services.ai` as well as permission. Clipboard reads need `clipboard-read` in the app manifest and browser support. A new grant can require a restart. Removing one can reload the frame. When embedded inside another Alto app, AI requests go up to the outer shell. [Try a permission prompt](#/permissions).

## Load and error callbacks

- `onVerified(app)` runs once your page has identified the app. You can display its name and build while the frame loads.
- `onLoad(app)` means the frame is ready to show. The app may still be fetching data.
- `onLog({ level, text, time })` receives app logs. The level and text are strings. The time is a number in milliseconds. Treat the text as private, untrusted input.
- `onError(error)` receives an `EmbedError` with a string `code` and a `message`. Include a fallback for other codes.

Both load callbacks receive an `EmbeddedApp` with `id`, `signed`, `name` and sandbox `origin`. The `icon` and `release` fields are optional.

For a bundle, `app.release?.version` is a string (`"0"` when omitted). Compare builds using `app.release?.build`, a **number** when supplied. A remote website has no `release`. Inside the app, [`alto.ready()`](../03-app-sdk/01-app-sdk.md#startup-and-version) reports the bundle’s version and build.

| Code | First check |
| --- | --- |
| `fetch-failed` | Was the bundle URL reachable from this page? Did a cross-origin response allow the read? |
| `not-a-bundle` | Did a redirect or rewrite return HTML? |
| `unsigned` | Does this source require a signed bundle? Is the unsigned URL on this page’s origin? |
| `bad-url`, `bad-sandbox`, `bad-salt` | An option isn’t valid. The message says what it has to look like. |
| `wrong-app`, `wrong-build` | Compare the deployment with the expected identity and build. Keep the check in place. |
| `bad-signature`, `bad-identity` | Use a known good release and inspect the publisher’s packaging step. |
| `identity` | The publisher’s DID document doesn’t list the key that signed this bundle, or lists it no longer. Compare the document with the key you sign with, then publish a release signed with a listed key. |
| `publisher-unavailable` | The publisher’s DID document couldn’t be read, and the app needs it now: on its first open, on the first open of a new release, after a withdrawn key, or a week after the last check. Check that it’s online and sends `Access-Control-Allow-Origin: *`. |
| `rollback`, `same-build`, `below-floor` | `src` serves an older build than this copy already ran, another bundle with the same build number, or a build below the publisher’s minimum. Raise `build` with every release. |
| `verify`, `mismatch` | The bundle or one of its files doesn’t match its signature. Upload the release again, and check that nothing between your host and the browser changes it. |
| `no-sandbox` | Check your page’s own address first. It has to be on HTTPS, or on `http://localhost` or `http://127.0.0.1`. If your page’s frame policy blocks the sandbox, the message names the address to add. Otherwise check connectivity. |
| `storage-blocked` | The browser gives the app’s frame no storage, as some do with third-party cookies blocked. The message tells the visitor how to allow it. `<AltoApp>` shows it. |
| `service-worker-unavailable` | The browser runs no service worker for the app. The message says why. Try a normal window or another browser. |
| `network-not-limited` | You passed `unstable_network: "none"`, and this browser can’t keep an app from other servers. Chrome 159 and later can. |
| `network-not-checked` | The same option, but the browser couldn’t be checked. This happens offline or on a very slow connection. Try again. |
| `framed` | Your page is in a frame of another site. An app with `unstable_network` opens only where your own pages are around it. |
| `too-many` | Ten copies of an app with `unstable_network` are open on your site already, in all tabs together. |
| `not-kept` | The browser window doesn’t keep the app’s files, as some private windows do. Try a normal window. |
| `not-opened` | The app was started four times and didn’t come up. Reload the page. If it stays, check the bundle and its signature. |

See [Configure an embedded app](#/embed-options) for a working status display and [debugging](#/debug-an-app) for app errors.
