# @alto-os/cli

Use `alto` to run, sign and publish [Alto](https://alto-os.com) apps, or connect a terminal or coding agent to
your Alto files. You’ll need Node.js 22.18 or later and npm on macOS or Linux.

```sh
npm install -g @alto-os/cli
alto --help
```

To try the CLI without adding a global command, run `npx @alto-os/cli --help`. **Both methods download and keep
a copy of the CLI**, even for `--help`.

[Use the CLI](https://alto-os.com/docs/cli) · [Run an app locally](https://alto-os.com/docs/local-development) · [Command reference](https://alto-os.com/docs/cli-reference)

## How it updates

This package is small and rarely changes. The first time you run `alto`, it downloads the current release from
alto-os.com, checks its signature and keeps it in `~/.local/share/alto-cli` (or `$XDG_DATA_HOME/alto-cli` if set).
The CLI updates itself there. Run `alto update` for an immediate check. `ALTO_AUTO_UPDATE=0` turns off automatic updates
after the initial download.

If you already installed Alto’s CLI from alto-os.com, you can keep using it. To switch from that npm installation,
run `npm rm -g alto-cli` first. Your sign-ins and settings stay. If you used `alto git-setup`, run it again.
The package called `alto-cli` on the npm registry is unrelated. [Check an existing command](https://alto-os.com/docs/cli#install).

## Remove the CLI

For a global install, run `npm rm -g @alto-os/cli`. For either method, you can then delete the downloaded
`alto-cli` folder at the path above. This leaves the [CLI configuration](https://alto-os.com/docs/cli-reference#configuration-and-updates) in place.
