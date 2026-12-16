# Signing and identity

Every appOS app is signed, and every app is its own DID. The DID decides the origin the app runs on, so it decides whose data the app can see. Only keys the DID lists can put code on that origin.

## Signed bundles

An app file is a Web Bundle (`.wbn`, version b2) with two more sections, which other Web Bundle readers skip:

- `integrity`: `[ { "index" => SHA-256, "primary" => SHA-256 }, responses ]`, where `responses` is one 32-byte SHA-256 per index entry, in index order, each over the bytes the index points at (the response, `[headers, body]`). The SHA-256 of this section is the build hash: the build's name, the same whether it is signed or not.
- `signature`: `[ [ key, sig ], … ]`. `key` is a multikey (`z6Mk…`, Ed25519); `sig` signs the line `appos-bundle-integrity` and a newline, then the build hash. A key type appOS doesn't know is skipped and doesn't count as a signer.

The app's DID is its manifest's `appos.did`. Each file checks on its own, so a bundle on any static host that answers Range requests opens file by file.

A build with a file of 4 MiB or more is still a Signed Web Bundle (`.swbn`), until appOS bundles hash big files in pieces: an integrity block in front of a `.wbn`, as in the [integrity signature explainer](https://github.com/WICG/webpackage/blob/main/explainers/integrity-signature.md), in the form Chrome and wbn-sign write.

- Magic `F0 9F 96 8B F0 9F 93 A6`, version `32 62 00 00` (`2b\0\0`). Other versions are refused.
- Attributes: `{"webBundleId": "<the app's DID>"}`.
- Each signature has exactly one attribute: `ed25519PublicKey` (32 bytes). Anything else is refused, `ecdsaP256SHA256PublicKey` too, and every signature must be valid.
- Each signature covers the SHA-512 of the `.wbn`, the integrity block with an empty signature list, and its own attributes, each prefixed with a 64-bit big-endian length.

A signature only counts if its key is one the DID lists. A key that merely sits in the bundle proves nothing.

## DIDs

- **`did:key:z6Mk…`**: an Ed25519 key. Only that key can sign the app, ever: the key is the identity. Needs no network. Apps you make here, push from a folder or install unsigned are `did:key` apps. Choose it when you want the key fixed for good.
- **`did:web:<host>[:path…]`**: keys come from `https://<host>/.well-known/did.json`, or `https://<host>/<path…>/did.json` with a path. HTTPS on port 443 only, no redirects, served as JSON, 64 KB at most, 5 seconds. **It must send `Access-Control-Allow-Origin: *`**: the app's sandbox reads it in the browser, straight from your host, so no server of appOS's learns which app runs. Without the header the app doesn't install; `appos publish` and `appos dev` refuse until it is there.
- **`did:plc:…`**: keys come from `https://plc.directory/<did>`, read in the browser too (it sends the header). The usual atproto key is secp256k1, which bundles can't be signed with, so add an Ed25519 key for appOS named `appos` ([below](#a-plc-key)).

Only canonical DIDs are accepted, checked before anything is hashed: a lowercase public host, no port, no `localhost`, `.local` or other special-use names, no IP addresses, `%XX` escapes in uppercase and only where needed, no query or fragment.

The keys allowed to sign a `did:web` are the Ed25519 keys in the document's `assertionMethod`; other keys there (P-256, secp256k1) are skipped. Each entry is either embedded or a `<did>#fragment` that points into the same document's `verificationMethod`. Its `controller` must be the DID, and the document's `id` must be the DID exactly. Keys are written as `Multikey` with `publicKeyMultibase`, or as `publicKeyJwk`. Nothing is fetched to look up a key.

### A PLC key

plc.directory writes no `assertionMethod`. A `did:plc` app's key is the one Ed25519 key whose id is `<did>#appos` in `verificationMethod`, with the DID as its `controller`; every other key in the document is skipped. Only the account's rotation keys can change `verificationMethod`, so `#appos` carries the same authority `assertionMethod` would.

To add it, submit a PLC operation that sets `verificationMethods.appos` to the signing key's `did:key` (the `did:key:` line `appos keygen` prints) and keeps every other entry as it is:

```json
"verificationMethods": {
  "atproto": "did:key:zQ3sh…",
  "appos": "did:key:z6Mk…"
}
```

When your PDS holds the rotation key, as it does for most Bluesky accounts, ask it with `com.atproto.identity.requestPlcOperationSignature` (it emails you a token), then `signPlcOperation` with that token and the whole map above, then `submitPlcOperation` with the signed operation. The PDS refuses an operation that drops or changes `atproto`. With a rotation key of your own, sign the operation yourself. The document then lists:

```json
{
  "id": "did:plc:…#appos",
  "type": "Multikey",
  "controller": "did:plc:…",
  "publicKeyMultibase": "z6Mk…"
}
```

Without it, nothing may sign the app: appOS refuses it and says the document has no Ed25519 key at `#appos`. To change the key, set `appos` to the new one and sign the next release with it ([Changing keys](#changing-keys)).

## Origins

An app runs on an origin made for the page right around its frame: appOS, a site that embeds it, or another app. The label is a hash of the app's id (its DID, or an unsigned bundle's or URL app's URL) and that page's origin, as the browser names it:

```
label  = base32(SHA-256(UTF-8 JSON [id, parent origin]))   lowercase, no padding, all 52 characters
origin = https://<label>.apps.auiusercontent.com
```

A page that brings a secret salt (32 random bytes; appOS keeps one per install, `workers/dashboard/src/lib/origins.ts`, and any site may) runs a signed app, one named by its DID, on a label from the app's key in that salt. An unsigned bundle or URL app keeps the label above.

```
key    = base64url(HMAC-SHA-256(UTF-8 salt, UTF-8 "appos:copy-key\n" + id))
chain  = base64url(SHA-256(UTF-8 JSON ["appos:chain", parent origin, key]))
label  = base32(SHA-256(UTF-8 JSON ["appos:chained", chain, id]))   all 52 characters
```

The sandbox checks the label against the page's origin either way, so every page has its own copy of every app, with its own data, and can open, update or erase only that one. The salt only keeps the label from naming the app, or the page, to anyone without it. It never reaches an app's origin: the boot page gets the app's key, in its fragment (`#appos=`, `workers/dashboard/src/lib/fragment.ts`), and removes it before anything else runs on the origin. The sandbox's keep origin holds a copy of the salt (appOS always, a site when it calls `keepSalt()`), so a page that loses its own storage can still find its apps' data. App info shows the origin in appOS; `appos origin <did> --parent <origin>` prints an unsalted one. Labels that don't belong to an app always contain a hyphen, so they can never match one.

Before AUI-856 an app ran on a label of its id alone, `base32(SHA-256(UTF-8 DID))` (52 characters), or on a hash of it with appOS's salt. The sandbox no longer opens those (AUI-856's cut); nothing moves from them, and apps start fresh on their new origins.

## The manifest

```json
{
  "name": "Todo",
  "version": "1.4.0",
  "appos": { "did": "did:web:simonfarshid.com:apps:todo", "build": 14 }
}
```

- `appos.did` is optional. When it is there, it must equal the bundle's `webBundleId`. `appos sign` signs as this DID unless `--did` says otherwise, and refuses if they differ. Leave the standard `id` alone; it must stay a same-origin URL.
- `appos.build` (a whole number that goes up with every build) stops rollbacks. Each origin remembers the highest build it ran and refuses older ones. `version` is only shown to people. See [Updates](03-updates.md#version-and-build).
- Apps without a build are ordered by `version`, which must then be one to four dot-separated numbers. No version counts as 0, so such an app can always be replaced and gets no rollback protection.

## What the sandbox checks

The app's own origin checks every bundle before it runs it: one appOS hands over, or one it reads by range from where it is published. appOS can't skip any of this.

1. The file is signed: a signature section, or a version 2b integrity block. Unsigned bundles are refused.
2. Every signature matches the contents, and each file its hash before it is used.
3. The manifest's `appos.did` names the app (a `.swbn`: if it has one, it equals the `webBundleId`).
4. The DID is resolved again, and its keys include a key that signed the bundle.
5. The label of the DID equals this origin's label.
6. The build is not lower than the highest one this origin ran.

A bundle handed over is kept under its hash: the build hash, or a `.swbn`'s SHA-512 of its `.wbn`. For one read by range, the origin keeps its signed head and the files it read, each checked against the signed file list. Either is checked again, from storage, every time the app opens. The DID's keys are cached on its origin, so apps open offline: a `did:key` app always, a `did:web` or `did:plc` app for 7 days after its last successful check. They are checked again on every update, and every 10 minutes when online. If the document stops listing the key, the app is removed from its origin; the person can still [fork](#forks) the build they have.

## Changing keys

No key is pinned unless you pin one. A bundle runs when a key its DID lists now signed it, whatever signed the builds before.

- **`did:key`**: the key is the app. A bundle signed by another key is another app. Choose it if you want the key fixed for good.
- **`did:web`**: the domain is the app, as with a website. A new key in `did.json` is accepted on every device, with the app's data kept.
- **`did:plc`**: the PLC log is the app; its rotation keys chain every change. A new `#appos` key is accepted the same way.

Remove a key from the document and the builds it signed stop opening (see above), so publish a build signed with the new key before you drop the old one.

A person can [pin](03-updates.md#pin-to-a-key) their copy of a `did:web` or `did:plc` app to the key that signed it: appOS then installs only that key's builds. The document still decides: a pinned copy stops, as any does, when its key is removed.

## Publish an app

```sh
pnpm appos keygen todo.key --did did:web:simonfarshid.com:apps:todo
# serve the printed did.json at https://simonfarshid.com/apps/todo/did.json
pnpm appos sign ./my-app --key todo.key --did did:web:simonfarshid.com:apps:todo
# → my-app.wbn, signed, ready to host or drop on appOS
```

The did.json lists the public key:

```json
{
  "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
  "id": "did:web:simonfarshid.com:apps:todo",
  "verificationMethod": [{
    "id": "did:web:simonfarshid.com:apps:todo#appos",
    "type": "Multikey",
    "controller": "did:web:simonfarshid.com:apps:todo",
    "publicKeyMultibase": "z6Mk…"
  }],
  "assertionMethod": ["did:web:simonfarshid.com:apps:todo#appos"]
}
```

Keys are written with mode 600. `appos sign` takes a folder (built first if it has a build script) or a `.wbn`, and signs it with appOS's own signer (`workers/dashboard/src/lib/swbn/integrity.ts`), which also signs the bundle's file list so it loads from any static host that answers Range requests. To ship new versions to installed copies, see [Updates](03-updates.md).

## Apps of your own

When you install an unsigned `.wbn` or make a dev app, appOS makes a new Ed25519 key for that one app in the browser. Keys are never shared between apps, and they can't be exported. The app becomes that key's `did:key`, and every update is signed with the same key, so the origin and its data stay. A dev app's preview and its home screen copy use two keys, so they keep separate data.

The key lives only in this browser's storage. Clearing site data for appOS loses it, and with it the app's origin: the app can be installed again, but as a new app with empty data. There is no key backup yet.

`appos push` does the same from the command line. It keeps one key per folder in `~/.config/appos/keys/`.

## Forks

Anyone can fork an app they have, at any time: "Fork…" in the app's menu on the home screen. A fork is the build that runs on this device, signed again with a new key made here ([Apps of your own](#apps-of-your-own)). So it is a new `did:key` app on a new origin, and the person who forked it is its publisher: only their key signs its updates. The original stays installed and keeps updating.

appOS also offers Fork, after one confirm, when an app won't open: its DID no longer lists the key that signed it, its build is below its publisher's floor with no newer one out, or its publisher can't be reached to check it. That includes a build its publisher blocked. The block still protects what it is for, because a fork gets nothing of the publisher's.

**What a fork is made of.** The bundle's files, unchanged, and its manifest with three fields removed and one added:

- `appos.did`, `appos.update` and `appos.channels` go. A fork has no publisher's DID and follows nobody's feed.
- `appos.heritage` is added (below).
- `appos.build` is the next one after the original's, as for any bundle signed on a device.

Only a bundle packed by appOS's packer (`appos sign`, `appos push`, `@assistant-ui/appos/pack`) can be forked, and only when the whole build can be had: kept on the device, or still at the URL it loads from. An app that runs from a website has no bundle to fork.

**What a fork doesn't get.** Everything an app has is kept under its DID, so a new DID starts with none of it:

- **Storage.** Its origin is another one ([Origins](#origins)), so it starts empty. What the original kept on this device stays with the original.
- **Tokens on hosts.** A host hands out a token for a DID only to the origin that proves it is that DID's.
- **Sign-ins and the vault.** Sign-in redirects are registered per DID, and what an app seals on a host (`env.appos.sealKey()`) is sealed with a key derived from its DID. A fork starts signed out, and can't open what the original sealed.
- **Permissions and grants.** The fork asks again.
- **Publisher secrets and connections.** They are kept per app.

### `appos.heritage`

Where a fork came from, in its signed manifest, so it travels with the bundle:

```json
"appos": {
  "heritage": [
    { "did": "did:web:example.com:apps:mail", "name": "Mail", "version": "2.3.1", "build": 42, "forked": "2026-12-14" }
  ]
}
```

- An array, oldest first. A fork of a fork appends one entry. appOS reads the last 32.
- `did` (required) is the DID of the app forked from. `name`, `version` and `build` are that app's when it was forked, and `forked` is the day, `YYYY-MM-DD`. All four are optional. An entry without a `did` string is skipped.
- **It is credit, nothing else.** Whoever signs a bundle writes its heritage, and anyone can write any. Nothing is granted on it, no check of an app's identity reads it, and it never gets a check mark. App info shows the last entry as "Forked from Mail by example.com".

### A fork's files

A file belongs to its app, so a fork starts with none. The original's files stay with the original, and open in it as before.

- **Files on a host.** After a fork, appOS offers the files of the original that the person owns: "Also fork your 3 files?". Each one the person agrees to is copied on its host into a new file of the fork ([`_fork`](08-live-workers.md#forking-a-file)). The copy has the file's data: its database and its blobs. It never has the vault (the file's sign-ins, and the key that opens what the app sealed), and it isn't shared with anyone. Later, the Files app has "Fork into Mail…" on each of the original's files you own, and appOS asks before each: "Fork Plan into your fork of Mail?" Only a fork you made on this device is offered, by appOS's own record of making it.
- **Data on the device.** What the original kept in its origin's storage isn't copied.

## Who an app is by

- `did:web`: "by simonfarshid.com ✓" once its origin verified it.
- `did:plc`: "by did:plc:… ✓".
- `did:key`, made here (a dev app, `appos push`, or a [fork](#forks)): "Made on this device". A fork also says "Forked from Mail by example.com", with no check mark.
- `did:key`, installed from an unsigned `.wbn`: "Unsigned". It has no publisher signature; appOS signed it on this device so it can run in its own sandbox.
- `did:key`, a bundle signed by someone else's key: "Unverified publisher".

## Save an app file

"Download", in an app's menu on the home screen or in App info, saves the exact bundle its origin verified, as `<name>-<version>.wbn` (`.swbn` for one signed so). Installed somewhere else, it keeps its DID, and runs on that appOS's origin for it. A `did:key` app shows there as "Unverified publisher", because only this device holds its key: updates can only come from here.
