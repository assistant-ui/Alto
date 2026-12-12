# @assistant-ui/appos-host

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
