# Test a beta and release it to everyone

A **channel** is a feed that a copy of your app follows. Let a few people try an Export button before everyone sees it. Use the same app identity and release folder for stable and beta.

## Give testers a choice

Start with [Reading time and its update feed](03-distribute.md#make-a-release). Add `channels` to the `alto` object in `public/manifest.webmanifest`. Replace both URLs with your own.

```json
{
  "apis": [],
  "update": "https://downloads.example.com/reader/updates.json",
  "channels": {
    "beta": "https://downloads.example.com/reader/updates-beta.json"
  }
}
```

[Publish this version to stable](03-distribute.md#a-file-that-checks-for-updates) so the installed app knows about Beta. Start two test profiles on that release. The example calls it build 1.

## Ship to beta

Add the Export button, change `version` to `"1.1.0-preview"` and leave `alto.build` out for automatic numbering. Run this from the project directory.

```sh
alto publish . --key "$HOME/.alto-keys/reading-time.key" --out ../reader-releases --channel beta
```

Upload the new `.wbn` first, then `updates-beta.json`. Leave `updates.json` alone.

In one profile, open **App info → Channel → Beta**. Alto checks the beta feed. Reopen the app when prompted and try Export. In the other profile, stay on **Stable** and choose **Check for updates**. You should still have build 1 without Export.

**Switching back to Stable changes which feed Alto checks.** It won’t downgrade a tester from build 2 to build 1. Check the installed build under **Version**.

## Promote a tested build

If the beta is ready, add its exact bundle to the stable feed.

```sh
alto promote ../reader-releases --from beta --to stable
```

Check that the build, `src` and `hash` match in both feeds. With the files in the same folder, only `updates.json` needs uploading. The tested code and its version label stay the same. If you change even the label, publish a new build.

## Fix both versions before the beta is ready

Suppose empty drafts count as one word in both versions. You need the fix everywhere, but Export still needs work. Start from the two original releases, **before promotion**.

| What to ship | Stable sees | Beta sees |
| --- | --- | --- |
| Stable build 1, then beta build 2 | 1 · No Export | 2 · Export |
| Patch the stable source and publish to stable | 3 · Fixed, no Export | 2 · Export |
| Apply the same fix to the beta source and publish with `--channel beta` | 3 · Fixed, no Export | 4 · Fixed with Export |
| When Export is ready, promote build 4 | 4 · Fixed with Export | 4 · Fixed with Export |

While stable is on 3, people who stay on Beta still have the bug until 4. Switching to Stable now takes them to 3 and removes Export. Check that 3 can read files written by 2.

Run the two builds in order with the same key and release folder. Check both new bundles, upload them, then upload the two changed feeds. If a run stops halfway, inspect each feed’s newest entry and finish the missing release. Never reuse a build number for different bytes.

## Undo a release

If build 4 breaks Export, you can restore build 3’s code and release it as **build 5**. First check that it can still read data written by build 4. Pointing the feed back at build 3 won’t move people who installed 4.

After the promotion **Beta has build 4 too**, and each copy checks only its own channel. Publish build 5 to stable, then add it to the beta feed.

```sh
alto publish . --key "$HOME/.alto-keys/reading-time.key" --out ../reader-releases
alto promote ../reader-releases --from stable --to beta
```

Upload the new bundle first, then both feeds.

See [publish, promote and prune](#/release-commands/publish) for custom feed names, choosing a specific build and keeping older releases.
