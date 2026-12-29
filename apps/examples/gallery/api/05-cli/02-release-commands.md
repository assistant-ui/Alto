# Build and release commands

Use [`alto`](01-cli-reference.md) from the app directory. `alto dev` starts a local session. `pack`, `sign` and `publish` write files. `push` and `secrets` send something to a server. For a complete release follow [Sign an app and ship updates](#/distribute).

## dev

`alto dev <dir> [--url <site>] [--port <port>] [--no-build] [--no-open] [--json]`

```sh
alto dev . --no-open
```

Open the entire printed link on the same computer. The CLI serves the build on loopback and watches the source folder. Save a change and check the next build. Stop with Control-C. Keep the link private. It includes access information and can work again when you restart the command.

- `--url` chooses the Alto site for the link, overriding `ALTO_URL`. Defaults to `https://alto-os.com`.
- `--port` chooses a port from 1024 to 65535. By default the CLI reuses one for the folder.
- `--no-open` prints the link without opening a tab. `--json` emits one line per event with `link`, `build` or `error`.
- The watcher skips dotfiles, dependency and output folders and bundles. Restart it after changing an ignored input.

The preview uses a development key tied to this folder. Moving the project can change its identity. Even if your manifest names a domain, the preview uses its own `did:key` and ignores the release feed. Keep [test files](#/live-files/build-and-try-it) separate from real data. See [Try it in Alto](#/local-development/try-it-in-alto) for browser permissions and troubleshooting.

## How folders build

Use `--no-build` to reuse existing web files. Otherwise the CLI can run the project’s build script or the Next.js adapter. Run build commands only for projects you trust.

For ordinary projects the CLI looks for a built `index.html` in `node_modules/.alto/dist`, `dist`, `build` and `out`. If several match it picks the most recently written build. It can also use the supplied directory itself. For Next.js it uses the adapter’s build record. Check the packing message for the actual directory.

Point the command at finished site files if you need an unambiguous choice. An HTML file that still loads a TypeScript or JSX entry needs a build. Keep private files outside the folder you pack.

## pack

`alto pack <dir> [--out <file.wbn>] [--no-build]`

```sh
alto pack . --out ../preview.wbn
```

Creates an unsigned web bundle for a [same-origin embed](#/embed-an-app). The default is a sibling file named after the folder. If the site is already built and you only need packaging, the [SDK packer](#/build-tools) works without the full CLI.

## keygen and sign

`alto keygen [keyfile] [--did did:web:<host>[:path]]`

Choose a path outside the app and outside version control. Without a path the CLI creates `alto-signing.key` in the current directory. It refuses to overwrite an existing key. Save a protected backup. Losing the key for a `did:key` app means losing the ability to publish updates as that app.

The output includes the public `did:key` and a sample domain document. `--did` changes the domain example. It doesn’t publish it. [Set up a domain identity](#/distribute/use-a-domain) before distributing a domain-signed app.

`alto sign <dir-or-bundle> --key <keyfile> [--did <did>] [--out <file.wbn> | --in-place] [--build <n>] [--no-build]`

Signs a directory or an **unsigned** bundle. The CLI prints the file it writes. For a directory the default is a sibling file named after it. For `app.wbn` it’s `app.signed.wbn` beside the input, which stays as it is. Use `--out` for another path or `--in-place` to replace the input file.

- If the manifest sets `alto.build`, the CLI uses it. A conflicting `--build` is an error.
- Otherwise pass `--build` or supply an update feed the CLI can read. For a first standalone build, start at `1`. The maximum is `2147483647`.
- Use a higher number for each new bundle under the same identity, across all channels. The display `version` can be different from the build number.

## publish

`alto publish <dir> --key <keyfile> --out <dir> [--did <did>] [--channel <name>] [--feed <file>] [--keep <n>] [--no-build]`

This writes a signed bundle and a JSON feed **on this machine**. Use a separate release folder for each app identity. The app needs a manifest with a display `version`. Without `alto.build`, the CLI chooses one above the highest build in `--out` and the feeds named by `alto.update` and `alto.channels`. The live URLs must return feed JSON or a 404. The CLI uses those URLs for numbering. It adds entries to the **local** feed, so keep your release folder between runs.

| Flag | Effect |
| --- | --- |
| `--channel beta` | Select a named channel. The default is `stable`. Add its URL to `alto.channels` for users to select it in App info. |
| `--feed custom.json` | Override the output feed path relative to `--out`. Otherwise the CLI uses the configured URL’s JSON filename or falls back to `updates.json` or `updates-<channel>.json`. |
| `--keep <n>` | Prune older releases locally as part of publishing. Review [pruning](#prune) first. |

To make the release available, upload the new bundle first and the feed last. The URL in `alto.update` or the publisher document has to point at that feed. [Test an update](#/distribute/try-the-first-update) with a copy of the earlier build.

## promote

`alto promote <dir> --from <channel-or-feed> --to <channel-or-feed> [--build <n>]`

```sh
alto promote ../reader-releases --from beta --to stable
```

Adds the tested entry to the destination feed without rebuilding the app. Choose a specific source build with `--build`. Otherwise the newest one is used. For custom feed names, pass actual `.json` paths relative to your working directory. Channel names use the release directory. Upload the updated feed when ready. See [Test a beta](#/release-channels) for a full example.

## prune

`alto prune <dir-or-feed> --keep <n>`

**This can delete local bundles.** Work on a backup first. A directory applies to each JSON feed in it. A file targets one feed. Keep at least one build. Entries with `"pinned": true` survive, and bundles still referenced by another feed in that directory are retained. This command doesn’t remove remote objects.

## push

`alto push <dir-or-bundle> [--name <slot>] [--key <keyfile>] [--did <did>] [--url <site>] [--no-build]`

For a development dashboard you operate. This installs or updates a build on that dashboard. The default is `http://localhost:10031`. `--url` overrides `ALTO_URL`. The CLI needs that dashboard’s token from `--token`, `ALTO_TOKEN` or a local `.alto-token` file. Keep it out of command history and logs. For a personal file host use [`alto host push`](01-cli-reference.md#personal-hosts).

## origin

`alto origin <did> --parent <origin> [--sandbox <template>]`

Prints the app origin for an embed without a salt. Use the parent site’s origin including the port. Alto uses a salt, so use **App info** to see the actual origin in Alto. For your own website, see [`copyOrigin`](#/shell-loader/copyorigin).

## secrets

`alto secrets <dir> [--key <keyfile>] [--did <did>] [--env <file> | --clear] [--cloud <origin>]`

**Experimental.** Uploads server settings for the app identity. A successful upload replaces the entire set, including for other files that use that app. Check the target cloud, identity and names in the file first. The CLI uploads without asking, then prints the names it set and removed. With nothing to send, it stops and changes nothing. Use `--clear` to remove the entire set. Prefer an explicit `--env` file relative to the app directory. Otherwise the CLI reads `.env` or, for Next.js, the project’s environment files. It excludes `NEXT_PUBLIC_*`.

Without `--key` this requires a compatible Mint that holds the app key. Use `--mint <origin>` to name it and sign in there. Check the [limits and deployment example](#/backends/configure-server-secrets).

## Git

`alto git-setup [origin]` changes **global Git configuration** for the selected Alto origin. It sets `useHttpPath` so Git can distinguish files and tells Git to use Alto’s credential helper for that origin. Other helpers keep their settings, but Git skips earlier ones for this origin. Read the printed settings and any warnings about which helpers Git will run. Use this only for files offering Git access.

A later clone, fetch or push can open a browser to authorize access to that file. Git runs the helper. Don’t run it by hand to inspect its output. Set `ALTO_NO_BROWSER=1` in a remote terminal to follow the manual sign-in instructions. Keep sign-in links and the CLI’s local credentials private.
