# Updates

appOS keeps apps up to date itself. An app says where its new builds are listed, and appOS checks there. Where a file comes from doesn't matter. An update is installed only if it is signed by a key the app's DID lists and has a higher build number.

## Version and build

Every app has two numbers, as on iOS and Android:

- `version` is what people see in App info, like `2.3.1`. It's free text. You can go from `1.0.0` to `0.0.1` if you like.
- `appos.build` is a whole number: 1, 2, 3, … It goes up with every build you publish. appOS compares builds, never versions, to decide what is newer.

```json
{
  "name": "Todo",
  "version": "2.3.1",
  "appos": {
    "did": "did:web:simonfarshid.com:apps:todo",
    "build": 42,
    "update": "https://simonfarshid.com/apps/todo/updates.json"
  }
}
```

App info shows this as `2.3.1 (42)`.

An example: an app first shipped as `1.0.0`, before builds existed. The next release is `0.0.1` with a build number. Installed copies still update to it, because any build counts as newer than an app without one. A lower version number is fine. A lower build is not.

Apps without `appos.build` still work. Their `version` must then be one to four numbers, like `1.0.0`, and orders their updates as before. Once an app has run a build, a bundle without one counts as older and is refused.

## Say where updates are

The app's feed is the `updates.json` that lists its builds. For a `did:web` or `did:plc` app, list it in the DID document. Every copy follows the feed named there, and share links find the app by it:

```json
"service": [{
  "id": "did:web:simonfarshid.com:apps:todo#updates",
  "type": "AppOSUpdates",
  "serviceEndpoint": "https://simonfarshid.com/apps/todo/updates.json"
}]
```

- The DID document is the publisher's say now: appOS reads it again with every identity check (every 10 minutes while the app runs), so moving the feed there moves every copy. When it differs from `appos.update`, the DID's wins.
- `appos.update` in the manifest is the feed for a `did:key` app, which has no DID document, and the fallback when the document names none. The URL is inside the signed bundle, so nobody else can change it. `appos publish` warns when the two differ.
- Either way it must be `https` on port 443, on a public host: no IP addresses, `localhost`, `.local` or other special-use names. A custom feed or channel picked in App info still comes first, and every build a feed lists is checked against the DID's keys.

## Where an app came from

An installed app's source says where it came from and how it behaves under updates. App info shows it. It is a DID URL:

- **`did:web:x`** (or a `did:plc`). It follows the domain: the feed its DID document names. An app installed from a URL, an install link, the App Store or an uploaded file gets this source, not the URL its build was read from. Installs from before kept that URL, and read as their DID.
- **`did:key:z`**. A `did:key` app has no DID document, so it follows the feed in its bundle (`appos.update`), if there is one.
- **`did:key:z?updateFeed=did:web:x`**. Pinned to a key ([below](#pin-to-a-key)): builds come from `x`'s feed, but appOS installs only ones key `z` signed.
- **Uploaded file**. An uploaded build with nothing to follow (a `did:key` bundle without `appos.update`). It changes only when installed again.

An upload is an install like any other: a `did:web` build you upload follows its feed, so a newer published build replaces a local test build. Set "Install updates" to Off to keep one.

### Pin to a key

App info has "Pin to this key" for a `did:web` or `did:plc` app, once its origin verified it. A pinned app is still the same app: the same DID, origin, data and sign-ins. appOS then installs only builds signed by the key that signed the build you have, wherever a build comes from: the feed, a file's host, the cloud, an upload. A build signed by another key is refused, and the check says so. "Follow x" in App info undoes the pin, and the app takes the domain's newest build again.

- **A pin only narrows.** The DID document still decides whether a build runs at all. If the domain stops listing the key, the app stops opening, pinned or not; and its [minimum build](#a-minimum-build) still stops old builds. A pin can never make a copy run what its publisher revoked: sign-ins and host tokens belong to the DID, so a copy that ran a revoked key's builds would hold them as the publisher's.
- **What it is for.** A domain that changes hands, or is taken over, can add a key and sign a build with it. A pinned app doesn't take that build. The worst that happens is that it stops opening.
- **To keep an app past its domain's say**, [fork](02-signing.md#forks) it. A fork is a new `did:key` app with your key, and gets nothing of the publisher's.
- **Where it is kept.** In appOS's record of the app on this device. The app's origin is never told: it trusts nothing on the word of the page around it, so every check it makes is the same for a pinned app.
- An app opened by URL from a `.swbn` follows that URL, so it can't be pinned. Opening a `.swbn` by URL over a pinned app is an install like any other: another key's build is refused, the key's own goes in, and the app stays pinned and doesn't start following the URL.

## A minimum build

That entry can also carry `"minimumBuild": 42`. Every copy of the app then refuses any build below 42.

The manifest's `appos.minimumBuild` is a different thing: `{ "build": 50, "minimumBuild": 45 }` lets a copy that ran build 50 go back to any build from 45 up.

- **What it is for.** A build with a security bug stays signed forever. Sign-ins and host tokens are bound to the app's DID, not to a build, so without a floor any page could run the old build in a fresh copy and collect them. Set the floor once the fixed build is published.
- **Who enforces it.** The copy's own origin. It reads the document from the publisher, never from the page around it, and keeps the floor in its own record, which only goes up. A fresh copy refuses an older build, and a running copy stops at its next read of the document.
- **No "open anyway".** A choice would reach the sandbox through the page around it, and that page is who the floor guards against.
- **What the person sees.** appOS moves the app to a build at or above the floor from its feed, its file's host or the cloud. If none has one yet, the app says this version is too old to open and stays installed with its data; Update asks again. appOS never tells the person to remove it.
- **What it doesn't add.** The DID document already decides whether a copy runs: one that stops listing the signing key stops every copy ([Signing](02-signing.md#what-the-sandbox-checks)). The floor is the narrower tool, which stops old builds and keeps the app.

Put the floor in the document only after the build that reaches it is published. `appos publish` refuses a build below the document's floor, and so do `appos push` and `appos dev` when they sign the bundle. `appos sign` doesn't read the document, so check the floor yourself.

## updates.json

The feed lists builds, as in Chrome's Isolated Web Apps:

```json
{
  "versions": [
    { "version": "2.3.1", "build": 42, "src": "todo-2.3.1-42.swbn" },
    { "version": "2.3.0", "build": 41, "src": "https://cdn.example.com/todo-2.3.0-41.swbn" }
  ]
}
```

- appOS picks the highest `build` above the installed one. Entries it can't read are skipped.
- `src` can be relative to the `updates.json` URL. It follows the same URL rules.
- The bundle's own manifest must have the version and build the entry says, and the bundle must be signed as the same DID.
- Redirects are not followed. `updates.json` can be 256 KB at most, a bundle 32 MB. Requests time out after 10 and 60 seconds.

## Channels

A channel is another feed. List them in `appos.channels`:

```json
"appos": {
  "update": "https://simonfarshid.com/apps/todo/updates.json",
  "channels": { "beta": "https://simonfarshid.com/apps/todo/updates-beta.json" }
}
```

- The app's feed (the DID document's, else `appos.update`) is the `stable` channel. Channel names are lowercase, like `beta` or `dev`.
- In App info, "Channel" lists the app's channels and "Custom feed URL…" for development. A custom feed follows the same URL rules.
- Every channel gets the same checks: the DID's keys, the app's origin, a higher build.
- Builds only go up. Moving from beta back to stable keeps the beta build until stable has a higher one.

## Publish a build

```sh
pnpm appos publish ./my-app --key todo.key --out site/apps/todo
# → site/apps/todo/todo-2.3.1-42.swbn, listed in site/apps/todo/updates.json
pnpm appos publish ./my-app --key todo.key --out site/apps/todo --channel beta
# → listed in site/apps/todo/updates-beta.json
```

`appos publish` signs the folder like `appos sign` and adds the build to the channel's feed in `--out`. It refuses a build number that isn't above the feed's highest, or that another feed there already lists. Raise `appos.build` first. Upload the folder so the manifest's URLs point at its feeds.

## Promote a build

Promoting lists the same signed build in another channel. Nothing is signed again:

```sh
pnpm appos promote site/apps/todo --from beta --to stable
# the newest beta build; --build 42 picks one
```

`--from` and `--to` take channel names or paths to feed files. If the target feed is in another folder, the `.swbn` is copied next to it.

## Trust

An update goes through the same checks as an install, on the app's own origin:

1. Every signature is valid, and the bundle is signed as the app's DID.
2. The DID is resolved again, and a key that signed the update is listed in it, whatever key signed the installed build ([Changing keys](02-signing.md#changing-keys)).
3. This origin's label is the app's label for the page that runs it: the hash of its DID and that page's origin (with appOS's salt), as in [Origins](02-signing.md#origins).
4. The build is higher than the installed one, and not lower than any that ran.

Automatic updates never erase data. A publisher's new key needs nothing of the person: its DID lists it, so the build updates as any build does.

A build that can be read from its URL by Range requests isn't downloaded: the app moves to that URL, and its sandbox reads each file from there as the app asks for it, checked against the bundle's signed file list. That goes for an app whose bundle was stored here too: its stored copy goes, its data stays. The host then needs `Access-Control-Allow-Origin: *`.

**The feed and its builds must be served with `Access-Control-Allow-Origin: *`.** appOS reads them in the browser, straight from their host: the feed, and a build that can't be read by range (signed without a file list), which is then downloaded and stored whole. There is no proxy. Public `https` URLs only, no redirects, 256 KB for a feed and 32 MB for a build. A feed on a host without the header can't be read, and the app doesn't update.

## When it checks

- When you open the app.
- Every 6 hours while appOS is open.
- When you click "Check for updates" in App info, or pick another channel.

The update is installed right away, whether the app is open or not. An open app relaunches with it.

An app can also ask for its newest build itself with `appos.checkForUpdate()` (say, when its server says it is too old). appOS checks the app's feed and applies what it lists at once.

## Which build runs

```js
const { version, build, previousVersion } = await appos.ready();
appos.version;         // "2.3.1", once ready() resolved
appos.previousVersion; // "2.3.0 (41)" on the first launch after an update, else undefined
appos.onUpgrade((from, to) => migrate(from, to));
```

- `appos.ready()` asks appOS which build this frame runs and answers `{ version, build?, previousVersion? }`. Outside appOS it rejects with CloudError `no-shell`.
- `appos.version` and `appos.build` are the same, undefined until `ready()` resolved.
- `appos.previousVersion` is what this origin ran before, only on the first launch after an update: the version, or `version (build)` for an app with builds, so a new build with the same version counts. Undefined on every other launch.
- The SDK keeps the last one in the app origin's `localStorage` (`appos:version`). Where that is blocked or was cleared (Safari clears an app's localStorage every time it quits), the launch sees no previous version, and `onUpgrade` doesn't run.
- `appos.onUpgrade(fn)` runs once with `from` and `to`, on that first launch: migrate local data there ([Cloud backends](04-cloud.md#versions)).

## Settings

Each app has a setting in App info:

- **Automatic**: the default. Updates install as described above.
- **Ask first**: App info shows "Update available" with a button, and the icon gets a dot.
- **Off**: appOS never checks. "Check for updates" still works and only offers what it finds.

The setting covers appOS's own checks. The app's `appos.checkForUpdate()` applies its newest build whatever the setting, and so does an app read from its URL whose build is gone from there: it moves to its feed's newest. An app opened by URL from a `.swbn` follows that URL instead, so it doesn't move.

If a check or an update fails, the installed build keeps running and its data stays. App info shows "Last check: failed" and why.

## Apps without an update URL

Apps made on this device, dev apps, and apps with no feed (none in their DID document, no `appos.update`) aren't checked. They update when you install or push them again.

A [fork](02-signing.md#forks) is one of them. It leaves the original's feed (`appos.update` and `appos.channels` are removed as it is made) and never takes the original's updates: they are signed for another DID. The original keeps updating beside it.
