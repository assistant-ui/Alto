# Signing and identity

Every appOS app is signed, and every app is its own DID. The DID decides the origin the app runs on, so it decides whose data the app can see. Only keys the DID lists can put code on that origin.

## Signed bundles

An app file is a Signed Web Bundle (`.swbn`): an integrity block in front of a `.wbn`, as in the [integrity signature explainer](https://github.com/WICG/webpackage/blob/main/explainers/integrity-signature.md), in the form Chrome and wbn-sign write.

- Magic `F0 9F 96 8B F0 9F 93 A6`, version `32 62 00 00` (`2b\0\0`). Other versions are refused.
- Attributes: `{"webBundleId": "<the app's DID>"}`.
- Each signature has exactly one attribute: `ed25519PublicKey` (32 bytes) or `ecdsaP256SHA256PublicKey` (33 bytes). Anything else is refused, and every signature must be valid.
- Each signature covers the SHA-512 of the `.wbn`, the integrity block with an empty signature list, and its own attributes, each prefixed with a 64-bit big-endian length.

A signature only counts if its key is one the DID lists. A key that merely sits in the bundle proves nothing.

## DIDs

- **`did:key:z6Mk…`**: an Ed25519 key. Only that key can sign the app. Needs no network. Apps you make here, push from a folder or install unsigned are `did:key` apps.
- **`did:web:<host>[:path…]`**: keys come from `https://<host>/.well-known/did.json`, or `https://<host>/<path…>/did.json` with a path. HTTPS on port 443 only, no redirects, served as JSON, 64 KB at most, 5 seconds.
- **`did:plc:…`**: keys come from `https://plc.directory/<did>`. The usual atproto key is secp256k1, which bundles can't be signed with, so add an Ed25519 or P-256 key for appOS.

Only canonical DIDs are accepted, checked before anything is hashed: a lowercase public host, no port, no `localhost`, `.local` or other special-use names, no IP addresses, `%XX` escapes in uppercase and only where needed, no query or fragment.

The keys allowed to sign are the Ed25519 and P-256 keys in the document's `assertionMethod`. Each entry is either embedded or a `<did>#fragment` that points into the same document's `verificationMethod`. Its `controller` must be the DID, and the document's `id` must be the DID exactly. Keys are written as `Multikey` with `publicKeyMultibase`, or as `publicKeyJwk`. Nothing is fetched to look up a key.

## Origins

Each DID gets its own origin. The label is the hash of the DID:

```
label  = base32(SHA-256(UTF-8 DID))   lowercase, no padding, 52 characters
origin = https://<label>.apps.auiusercontent.com
```

The rule is the same for every DID method and uses all 256 bits. Labels that don't belong to an app always contain a hyphen, so they can never match one. That is the app's origin in a site that embeds it, and `appos origin <did>` prints it.

appOS itself runs each app on an origin of its own per install, so the origin doesn't name the app to anyone but that appOS (`src/lib/origins.ts`). Each install keeps a random salt, and:

```
label  = base32(SHA-256(UTF-8 JSON ["appos:salted", DID, salt]))   52 characters
```

The salt reaches the sandbox only in the boot page's fragment (`#appos=`, `src/lib/fragment.ts`), which the boot page removes before anything else runs on the origin, and is never stored there. An app installed before this moves on its first open: the sandbox copies its data to the new origin, both sides compare a digest of what they hold, and the old origin keeps its copy. App info shows the origin; nothing outside that appOS can compute it.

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

The app's own origin checks every bundle before it stores it. appOS only hands over the bytes and can't skip any of this.

1. The file has a version 2b integrity block. Unsigned bundles are refused.
2. Every signature matches the contents.
3. If the manifest has `appos.did`, it equals the `webBundleId`.
4. The DID is resolved again, and its keys include a key that signed the bundle. That key is trusted here already, or the bundle is also signed by a key that is (see below).
5. The label of the DID equals this origin's label.
6. The build is not lower than the highest one this origin ran.

The signed bundle is kept under the SHA-512 of its contents and checked again, from storage, every time the app opens. The DID's keys are cached on its origin, so apps open offline. They are checked again on every update, and every 10 minutes when online. If the document stops listing the key, the app is removed from its origin.

## Changing keys

The keys that first sign an app are pinned on its origin. A later bundle signed by a new key is accepted only if the DID lists that key and either:

- the key is already pinned, or
- the bundle is also signed by a pinned key. This is the rotation statement: sign the first release under the new key with the old key too (two signatures in one `.swbn`). The old key can already be gone from the DID document.

Otherwise the app won't update, and says why. The user can choose "Replace and erase data", which deletes everything the app stored on this device and pins the new key. App info notes when an app's keys changed.

## Publish an app

```sh
pnpm appos keygen todo.key --did did:web:simonfarshid.com:apps:todo
# serve the printed did.json at https://simonfarshid.com/apps/todo/did.json
pnpm appos sign examples/todo --key todo.key --did did:web:simonfarshid.com:apps:todo
# → examples/todo.swbn, ready to host or drop on appOS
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

Keys are written with mode 600. `appos sign` takes a folder (built first if it has a build script) or a `.wbn`, and signs it with appOS's own signer (`src/lib/swbn/integrity.ts`), which also signs the bundle's file list so it loads from any static host that answers Range requests. To ship new versions to installed copies, see [Updates](03-updates.md).

## Apps of your own

When you install an unsigned `.wbn` or make a dev app, appOS makes a new Ed25519 key for that one app in the browser. Keys are never shared between apps, and they can't be exported. The app becomes that key's `did:key`, and every update is signed with the same key, so the origin and its data stay. A dev app's preview and its home screen copy use two keys, so they keep separate data.

The key lives only in this browser's storage. Clearing site data for appOS loses it, and with it the app's origin: the app can be installed again, but as a new app with empty data. There is no key backup yet.

`appos push` does the same from the command line. It keeps one key per folder in `~/.config/appos/keys/`.

## Who an app is by

- `did:web`: "by simonfarshid.com ✓" once its origin verified it.
- `did:plc`: "by did:plc:… ✓".
- `did:key`, made here (a dev app or `appos push`): "Made on this device".
- `did:key`, installed from an unsigned `.wbn`: "Unsigned". It has no publisher signature; appOS signed it on this device so it can run in its own sandbox.
- `did:key`, a `.swbn` signed by someone else's key: "Unverified publisher".

## Save an app file

"Download", in an app's menu on the home screen or in App info, saves the exact `.swbn` its origin verified, as `<name>-<version>.swbn`. Installed somewhere else, it keeps its DID and origin. A `did:key` app shows there as "Unverified publisher", because only this device holds its key: updates can only come from here.
