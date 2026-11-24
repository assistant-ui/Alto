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

An example: the appOS Docs app first shipped as `1.0.0`, before builds existed. The next release is `0.0.1` with a build number. Installed copies still update to it, because any build counts as newer than an app without one. A lower version number is fine. A lower build is not.

Apps without `appos.build` still work. Their `version` must then be one to four numbers, like `1.0.0`, and orders their updates as before. Once an app has run a build, a bundle without one counts as older and is refused.

## Say where updates are

`appos.update` is the app's feed: the `updates.json` that lists its builds.

- The URL is inside the signed bundle, so nobody else can change it. A newer signed build can move it.
- It must be `https` on port 443, on a public host: no IP addresses, `localhost`, `.local` or other special-use names.

To let share links find the feed, list it in the DID document too:

```json
"service": [{
  "id": "did:web:simonfarshid.com:apps:todo#updates",
  "type": "AppOSUpdates",
  "serviceEndpoint": "https://simonfarshid.com/apps/todo/updates.json"
}]
```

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

- `appos.update` is the `stable` channel. Channel names are lowercase, like `beta` or `dev`.
- In App info, "Channel" lists the app's channels and "Custom feed URL…" for development. A custom feed follows the same URL rules.
- Every channel gets the same checks: the DID's keys, pinned keys, the app's origin, a higher build.
- Builds only go up. Moving from beta back to stable keeps the beta build until stable has a higher one.

## Publish a build

```sh
pnpm appos publish examples/todo --key todo.key --out site/apps/todo
# → site/apps/todo/todo-2.3.1-42.swbn, listed in site/apps/todo/updates.json
pnpm appos publish examples/todo --key todo.key --out site/apps/todo --channel beta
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
2. The DID is resolved again, and a key that signed the update is listed in it. That key is already trusted for this app, or the update is co-signed by one that is.
3. The DID's label is this origin's label.
4. The build is higher than the installed one, and not lower than any that ran.

A bundle signed by a key the app hasn't trusted before is refused. Automatic updates never erase data. To move an app to new keys without a co-signature, install the new build by hand and choose "Replace and erase data".

Fetches go through the app's sandbox origin (`/__appos/fetch-update`), because update hosts rarely send CORS headers. It only answers appOS dashboards and only fetches public `https` URLs.

## When it checks

- When you open the app.
- Every 6 hours while appOS is open.
- When you click "Check for updates" in App info, or pick another channel.

The update is installed right away, whether the app is open or not. An open app relaunches with it.

An app can also ask for its newest build itself with `appos.checkForUpdate()` (say, when its server says it is too old). appOS checks the app's feed and applies what it lists at once.

## Settings

Each app has a setting in App info:

- **Automatic**: the default. Updates install as described above.
- **Ask first**: App info shows "Update available" with a button, and the icon gets a dot.
- **Off**: appOS never checks. "Check for updates" still works and only offers what it finds.

If a check or an update fails, the installed build keeps running and its data stays. App info shows "Last check: failed" and why.

## Apps without an update URL

Apps made on this device, dev apps, and apps with no `appos.update` aren't checked. They update when you install or push them again.
