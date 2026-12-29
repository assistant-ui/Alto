# Sign an app and ship updates

Give people a signed `.wbn` to install. To send updates, put each new bundle and a small JSON file called a *feed* on a static website. Alto checks the feed for a newer build of the same app.

This guide uses [Reading time](02-local-development.md) and the [Alto CLI](01-cli.md). For an Alto draft, [release separately with the CLI](02-local-development.md#start-from-an-alto-draft) or [publish from Home](../05-building-apps/02-publish-an-app.md). Only the original draft can update the Home version.

## Choose an identity

**Decide before you give anyone the first copy.** Alto recognizes the app by an identifier called a DID. The name, icon and download URL can change.

| What should identify the app? | What you need to keep |
| --- | --- |
| **A key** (`did:key`). Works without a domain. Alto can show **Unverified publisher**. | The same private key for every release. A new key makes a different app. |
| **A domain and path** (`did:web`). You can change which keys may sign. | Control of the domain and its public [identity document](#use-a-domain). Give each app its own path. |

Switching from `did:key` to `did:web` creates **a second app**. Your testers’ copies won’t update to it. Their files and local data don’t move automatically. [Already shipped?](#if-you-already-shipped)

For the key option, run this **once**. Keep the key outside the project, your uploads and version control. Back it up securely. Anyone with it can sign as this app.

```sh
mkdir -p "$HOME/.alto-keys"
alto keygen "$HOME/.alto-keys/reading-time.key"
```

For the domain option, follow [Use a domain](#use-a-domain) first. The key from `alto dev` is for development.

## Make a release

### A file that checks for updates

Pick a permanent HTTPS address for the feed. Use a host that returns **404** for the missing file until you upload it. Replace the example address below with yours.

For Vite, create `public/manifest.webmanifest`. For plain HTML, [link the manifest](../07-app-development/01-manifest.md#a-minimal-manifest) beside `index.html`. If you have one already, add `version` and `alto.update` to it.

```json
{
  "name": "Reading time",
  "start_url": "/",
  "version": "1.0.0",
  "alto": {
    "apis": [],
    "update": "https://downloads.example.com/reader/updates.json"
  }
}
```

In the project folder, run the following command. Use one release folder per app and keep it between releases.

```sh
alto publish . --key "$HOME/.alto-keys/reading-time.key" --out ../reader-releases
```

**`alto publish` writes local files.** Open `../reader-releases/updates.json`. A first release looks like this. Keep the full `hash` the CLI wrote. The `src` names the signed file beside the feed.

```json
{
  "versions": [{
    "version": "1.0.0",
    "build": 1,
    "src": "reading-time-1.0.0-1.wbn",
    "hash": "…"
  }]
}
```

Upload the **bundle first**, then **the feed** to the same directory. That way the file already exists when someone checks for updates.

- Serve both directly over HTTPS on port 443, without login, cookies or redirects. Send `Access-Control-Allow-Origin: *` on both.
- Use `application/json` for the feed and `application/webbundle` for bundles. Support [byte ranges](../03-embed-an-app.md#serve-a-signed-bundle). Test the URLs while signed out.
- Keep feeds within 256 KiB and 1,000 entries. Aim for bundles under 32 MiB so they also work when Alto downloads the whole file.

### One file to pass around

For a new app without a feed, leave `alto.update` out of the [manifest](../07-app-development/01-manifest.md) and run this instead.

```sh
alto sign . --key "$HOME/.alto-keys/reading-time.key" --build 1 --out ../reading-time.wbn
```

Send the file directly. For a change, sign with the same key and a higher build and have people open the new file in Alto.

## Try the first update

1. In a clean Alto profile right-click an empty part of Home and choose **App file… → Choose a file**. Open your first signed download. Check the version. Keep this profile.
2. Change something visible and set `version` to `"1.0.1"`. Run the same `alto publish` command. Look for build 2 in the feed. Upload the new bundle, then the feed.
3. On **Home**, open the app’s menu and choose **App info → Check for updates**. Follow any prompts. When you see **Update ready**, close the app tab and reopen from Home. Reading time should say **Version 1.0.1**.

**Open by URL** follows the bundle at that address. Use **App file…** to test the feed.

`version` is a label. **`build` decides which release is newer.** When you omit `alto.build`, the CLI takes the highest build it finds in the feeds named by your manifest and in `--out`, then adds one. Publish one release at a time.

People can choose **Automatic**, **Ask first** or **Off**. Expect old and new versions to overlap. To try changes with a smaller group first, [set up a beta channel](06-release-channels.md).

## Use a domain

For `did:web:example.com:apps:reader`, substitute your own domain and path.

1. Make a private key outside your project with `alto keygen "$HOME/.alto-keys/domain-reader.key" --did did:web:example.com:apps:reader`. Create the parent folder first.
2. Serve the **public JSON document** the command prints at the indicated URL, here `https://example.com/apps/reader/did.json`. Send `Access-Control-Allow-Origin: *`. Keep the private key off the site.
3. Set `alto.did` in the manifest to that exact ID. For every `sign` or `publish` command above, use `--key "$HOME/.alto-keys/domain-reader.key" --did did:web:example.com:apps:reader` in place of the key option.

If the domain document names a stable feed, it takes precedence over `alto.update`. Use the same address in both.

If a teammate will take over, they’ll need access to publish the feed and the bundles too. For a planned key change, list both keys under `assertionMethod` with distinct IDs. Release the next build with the new key. Wait until people have updated before removing the old one. Copies signed only by a key the domain no longer lists can stop opening.

## If you already shipped

- **No feed in a `did:key` app.** Add `alto.update`. Set `alto.build` above every build you’ve sent, including copies outside the feed. Publish with the original key. Give users that new `.wbn` to open once. Later updates can come through the feed.
- **Moving to a different DID.** Keep the old app available. Give people a way to export their notes from it and import them in the new one. Check the result before removing anything.
- **Bad release.** Restore the last good code and [ship it with a higher build](06-release-channels.md#undo-a-release). Older code needs to read files the bad release already wrote.

## When a release doesn’t show up

- **No Updates section.** Check the manifest inside the installed bundle. Check whether you used **Open by URL**.
- **Check failed.** Inspect the feed and bundle in the browser’s Network panel. Check status, CORS, paths and content. An HTML landing page in place of a JSON feed won’t work.
- **Still on the old release.** Compare the selected channel’s build number with **App info → Version**. Check for **Update ready**.
- **A second app appeared.** Compare **Source DID** in each copy’s **App info**. Removing an app can delete device-only data.

For other options see [Build and release commands](#/release-commands).
