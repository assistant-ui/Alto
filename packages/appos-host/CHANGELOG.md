# @assistant-ui/appos-host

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
