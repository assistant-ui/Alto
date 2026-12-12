# The appOS shell

What appOS does for the person using it: how it runs apps, Home and files, accounts, AI and permissions, the PWA and
shared frames.

## Apps and their origins

A web home screen that runs signed app bundles (`.swbn`). Every app is a
DID (`did:key`, `did:web` or `did:plc`) and runs on its own sandbox origin,
`https://<base32(sha256(did))>.apps.auiusercontent.com`, which `sandbox/`
provides: a boot page at `/__appos/boot.html` that verifies the signature
and identity before storing a bundle, and a service worker at
`/__appos/sw.js` that serves only verified bundles from IndexedDB. The rules
are in `src/lib/swbn/identity.ts` and the Docs app's "Signing and identity"
page (`apps/docs/content/01-spec/02-signing.md`).

## Home and files

There is no install step. Home shows apps (app-centric, Nov 20): opening a
file-based app (`appos.extension`) shows its start page (`src/start`): New
file, Open…, its recent files and all of them, its home file first. Any other
app goes straight into its home file (`appos.home`), its last-used file, or
a new one. Recent files on Home lists every LiveWorker on every host the shell is
signed in to and the files on this device (`src/lib/files.ts`,
`docs/backend.md` "Files"); App info lists an app's files and where each is
stored. The Files app (`apps/files`, in the App Store) lists every app's
files by host, through `appos.files.all()`, which only its DID gets
(`src/lib/files-app.ts`).

## Apps inside apps

An app can show another app's page inside its own (`appos.embed(slot, did, path)`, a page that app lists in
`appos.embeddable`) and tell it what is selected (`appos.setSelection`, heard there with `appos.onSelection`): the
Board's composer in Blueprints, quoting the lines selected. The shell runs the page as a frame of its own app over the
slot (`src/lib/embeds.ts`); the Docs app's "App files" page has the rules.

## Accounts

Manage accounts (first in appOS's menu, `/accounts`, `src/pages/Accounts.tsx`)
lists the accounts the shell is signed in to, one per host, none at first:
the appOS Cloud (assistant-ui accounts, `src/lib/cloud.ts`) and other appOS
hosts such as nomOS (`src/lib/live-workers/saved-hosts.ts`). Add account →
appOS Cloud, or Custom… with the host's address (`home.example.com`, or
`you@home.example.com`). A custom host must serve RFC 8414 metadata at
`/.well-known/oauth-authorization-server` naming its own origin as issuer,
its authorization endpoint on that origin and `/appos-host/v1/token`; the
shell then runs the code flow with PKCE and DPoP and comes back to
`/accounts` (the Docs app's "LiveWorkers" page, "Other hosts"). Each file
names its host, so apps keep working with that host's account. Sign out per
account; one host is the default for new files.

## AI, voice and permissions

Apps ask appOS for capabilities by type, never by provider
(`src/lib/capabilities/`, the Docs app's "AI, voice and permissions"):
`apposModel(id)` (`appos-client/ai-sdk`) is an AI SDK language model the
shell serves over a port, `appos.voice.transcribe()` streams text from the shell's microphone.
The shell picks the provider from Settings → AI & voice (the user's
Anthropic key; on-device speech or ElevenLabs), holds the keys in its own
IndexedDB, and asks once per app (`src/lib/permissions.ts`, grants keyed by
DID, revocable in Settings and App info). A granted microphone also puts
`allow="microphone"` on the app's frame from its next launch.

## Install as an app

appOS is a PWA. iPhone: open it in Safari, Share, Add to Home Screen (it
then gets persistent storage). Desktop Chrome or Edge: the install icon in
the address bar, or Install appOS in the appOS menu (click the appOS tab on Home). Installed on Chromium, it opens
`.swbn`/`.wbn` files (`file_handlers`): they run.

- `public/manifest.webmanifest`, icons in `public/icons/` (redraw with
  `node scripts/icons.ts`), iOS meta tags in `index.html`.
- Service worker: `pwa/sw.js`, emitted into production builds by
  `scripts/pwa.ts` with the precache list and a version hash. It precaches
  the shell, goes network first for pages (the cached shell offline) and
  cache first for `/assets/`, and leaves `/__appos/` alone. Dev never
  registers it.
- Updates: a new deploy installs in the background and appOS reloads into
  it at once (`src/lib/pwa.ts`); open apps come back and relaunch. "Update
  available, Reload" shows only if that doesn't take. It checks when appOS
  comes to the front, and hourly.
- The document never scrolls: the shell is fixed to the visual viewport,
  pages scroll in `.main`, apps in their frames, and the header pads for
  the notch (`viewport-fit=cover`, `src/lib/viewport.ts`).

## Shared frames

A frame on the canvas (a rectangle around windows) can be shared: right-click
inside it → Share…, pick Can view or Can edit, Create link. The link,
`/share/<id>#k=<key>`, opens a viewer in any browser, signed in or not: the
frame's notes, windows (pictures refreshed every 2 s: Browser pages, and in
Desktop builds with `shell.capture` any window that's clear on screen;
terminals otherwise as text; other apps as their icon) and everyone's
cursors, live. With Can edit, guests move notes and windows, focus windows
and add text (double-click). The owner switches access, sees who's there and
stops sharing from the frame's badge. "Simulate guest" adds a pretend guest
for demos (local to the owner's page, but guests see it too).

The cloud's ShareRoom (`cloud/share.ts`, one Durable Object per share) keeps
only the owner, a hash of the key and the access level, and relays messages;
it refuses view-only guests' edits. The owner's page applies edits inside
the frame only. Wire format and checks: `src/share/protocol.ts`. Creating a
share needs a sign-in.
