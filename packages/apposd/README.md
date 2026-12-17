# apposd

**An appOS host you run yourself, on a Mac, a Linux machine, or a Linux VM at home or in the cloud: each live file
runs walled off in a box of its own.**

appOS opens an app's files on a host: the appOS cloud by default, or any host you add in Manage accounts. apposd is
one you run yourself. appOS's shell signs in to it, sends it each app's signed build, and calls each file's
LiveWorker there. The LiveWorker is the app's own code, unchanged. apposd runs it in a box that can't read your files,
reach your network, or see the other files.

In your appOS checkout:

```sh
pnpm install
pnpm host:kit                                            # the host kit apposd runs on, built from this checkout
node packages/apposd/src/cli.ts init --name "Your Name"  # asks for the password that approves appOS here
node packages/apposd/src/cli.ts start                    # http://localhost:8787
```

Then in appOS: **Manage accounts → Add account → Custom**, type `http://localhost:8787`, and approve it on the page
that opens. `start` prints the exact address to type. To use it from your other devices, put HTTPS in front of it:
[on Linux](#run-it-on-linux-a-vm-a-server-or-a-machine-at-home), [on a Mac](#run-it-on-a-mac).

It needs Node 24 or later and pnpm 11. On Linux, it also needs bubblewrap. apposd runs the kit `pnpm host:kit` last
built into `dist-host/`, so build it again after each pull (`pnpm -C packages/apposd start` builds it, then starts).

## Where it runs

The box's walls come from the operating system: macOS's Seatbelt, or bubblewrap on Linux (the walls Flatpak uses).
Anything else is refused at `start`, before apposd serves.

| Machine | Run so far |
| --- | --- |
| A Mac (Apple silicon) | macOS 26.2, Node 24 and 26 (nodejs.org's builds). Pinboard's box tests also pass in CI under Homebrew's Node |
| Linux on arm64: a VM, a cloud server, a machine at home | Ubuntu 24.04 in a VM, set up from fresh by the steps below |
| Linux on x64 | Ubuntu 24.04: Pinboard's box tests in CI; apposd in an emulated x64 VM, where two timing checks missed at emulation speed |
| Other Linux distributions | Not tried. They need bubblewrap, and a kernel that lets it make user namespaces |
| A container (Docker, an unprivileged LXC) | Not tried. bubblewrap needs user namespaces, which Docker's default profile refuses; `start` then stops and says why. Run apposd on the VM itself |
| Windows | Only inside a Linux VM (WSL 2 is one), which hasn't been tried |

## What it does

- **Speaks `appos-host/v1`**, the protocol appOS's shell uses for hosts other than the cloud (appOS's spec,
  `08-live-workers.md`, "Other hosts"). apposd is its own OAuth server: you approve a shell with your password, the
  shell gets a token bound to its own key (DPoP), and only requests signed with that key, from that shell's origin,
  stand.
- **Runs only code a signed bundle carries.** Each build the shell sends is checked with appOS's own deploy checks:
  the signature, the app's DID and its keys (did:key, or did:web fetched from its publisher), and no downgrade.
  apposd runs the LiveWorker module out of that build, and nothing else. If a restore leaves the signed bundle or
  its LiveWorker module missing from `builds/`, apposd answers that build as `bundle-unknown` (409), so the shell sends
  it again and the missing files are restored. A file whose own build lost its files moves to the build the shell
  runs, unless that build is older than the newest one the file already ran: then it answers `build-gone` (409) until
  a shell that runs the file's build sends it again, since older code never runs on data a newer build upgraded.
- **Gives each file a Pinboard instance and a box.** The instance (`@assistant-ui/pinboard`) is the file's lifecycle:
  it starts on the first request, stops after 5 idle minutes, and starts again on the next one. The box
  (`@assistant-ui/pinboard/sandbox`) is a Node process the kernel walls in:
  - Its own folder holds its SQLite and is the only one it can touch.
  - On a `ctx.storage.sql.exec()` cursor, `rowsWritten` is the change in SQLite's `total_changes()` for the final
    statement, including writes with `RETURNING` and changes made by triggers. Workerd also counts index writes
    and schema writes, so its totals can differ. Node's SQLite does not expose rows visited. On apposd, `rowsRead`
    counts the final statement's result rows. A `SUM` over three rows reports one, and a scan that returns no matches reports zero.
  - `ctx.storage.kv.list({ prefix: "note:" })` synchronously iterates matching `[key, value]` pairs in UTF-8 key
    order. Use `start` (inclusive) or `startAfter` (exclusive) for the lower bound and `end` (exclusive) for the
    upper bound. `reverse: true` visits the highest keys first, and `limit` caps the number of pairs returned.
    Finish consuming the iterator before starting another scan.
  - It has no sockets, and its `fetch()` goes through apposd, which sends only https to hosts the app's
    `appos.network` lists. Every address must be public, and apposd connects to the address it checked.
  - It has memory and time limits. A box that crashes or passes a limit is started again on the next call.
- **Streams answers.** A body reaches the caller as the app writes it, so Statewire's HTTP transport stays live
  through the shell. An open stream can outlast a call's time limit, and its box makes it on a tenth of a core. A stream ends,
  in an error, at its first chunk after the sign-in it was opened with ends: `apposd revoke` or `passwd`, or for an
  app's own call, its token's 10 minutes.
- **Gives the app `env.appos`**: who's calling (you, as the owner), people, blobs, a sealing key, and the origins its
  pages call from (`env.appos.origins`, which Statewire's origin check reads): the shells signed in, and the app's own
  page, on each origin one of its app tokens was handed to. apposd keeps blobs and the key in a folder of its own beside
  the box's, which the box can't reach. A box learns the origins once, so when a shell signs in or out, or the app's
  page calls from an origin it hadn't, each file's box starts again on its next call, and the pages on its open
  streams reconnect.
- **Moves a file to a newer build** when the shell runs one, and runs the class's `onUpgrade(from, to)` once, as the
  cloud does. An older shell is served by the newer build.
- **Hands each app a token of its own** (the spec's "App tokens", with the kit's broker and record). An app's frame
  asks apposd's broker page, framed by the shell, for a 10-minute token. It then calls its file at
  `/api/cloud/app/v1/actor/…` itself, so its data never passes through the shell. A token names one app and the origin
  it was handed to. It reaches that app's files only, and nothing only the shell may do (delete, share, and so on).
  Approving a shell with your password also signs you in on apposd's own pages, which is what the broker needs. A
  shell you approved needs no second consent.

```
appOS shell ──appos-host/v1 (DPoP)──▶ apposd ──▶ Pinboard instance "Doc-…" ──▶ box: the app's Doc class
app's frame ──/api/cloud/app/v1 (its app token)──▶ ┘
                                         │                                       └─ boxes/Doc-…/  (its SQLite)
                                         ├─ apposd.sqlite  (owner, sign-ins, app token record and key, builds, files)
                                         ├─ builds/        (kept signed bundles, their LiveWorker modules)
                                         └─ host/Doc-…/    (its blobs, its sealing key: never the box's)
```

When restoring an older backup, a complete attachment can be read even if another attachment is missing parts.
Restore the missing parts to their original folder and restart apposd. The next attachment read migrates the recovered bytes.

## What it doesn't do (yet)

- **No live sockets.** A WebSocket upgrade is refused (501), and a request's body arrives whole; only answers stream.
  appOS's spec doesn't open live sockets to other hosts yet either.
- **No `schedule()`, alarms or notifications**, which appOS's spec also lists as not yet on other hosts.
- **One person.** Every file is yours, and there is no sharing.
- **No agent sign-ins** (`appos host login`), no MCP at a file's `/mcp`, and no open web.

## Run it on Linux (a VM, a server, or a machine at home)

These are the steps a fresh Ubuntu 24.04 VM was set up with. Every Linux machine runs apposd the same way; on another
distribution, install the same packages with its package manager.

### 1. Packages, Node and pnpm

A VM fresh from a cloud image installs packages of its own on first boot and holds apt's lock while it does, so wait
for that first. Ubuntu's own Node is too old (18 on 24.04), so take nodejs.org's build, checked against its published
sums:

```sh
cloud-init status --wait     # only on a VM made from a cloud image
sudo apt-get update && sudo apt-get install -y git bubblewrap libatomic1 xz-utils curl
arch=$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/')
base=https://nodejs.org/dist/latest-v24.x
curl -fsSLO "$base/SHASUMS256.txt"
file=$(grep -o "node-v[0-9.]*-linux-$arch\.tar\.xz" SHASUMS256.txt)
curl -fsSLO "$base/$file" && sha256sum -c --ignore-missing SHASUMS256.txt
mkdir -p ~/node && tar -xJf "$file" -C ~/node --strip-components=1 && rm "$file" SHASUMS256.txt
echo 'export PATH="$HOME/node/bin:$PATH"' >> ~/.profile && . ~/.profile
npm install -g pnpm@11
```

### 2. Let bubblewrap make its namespaces

The box starts in an empty, read-only root holding only Node, its libraries and the app's code, with its own folder
the one place it can write. It has no network but a loopback of its own, sees no other process, and can't start one.

Ubuntu 23.10 and later let only programs AppArmor allows make user namespaces, which bubblewrap needs. Allow it once
with this profile:

```sh
sudo tee /etc/apparmor.d/bwrap <<'END'
abi <abi/4.0>,
include <tunables/global>
profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
  include if exists <local/bwrap>
}
END
sudo apparmor_parser -r /etc/apparmor.d/bwrap
```

`start` runs an empty box before it serves. Without bubblewrap, or with AppArmor still in its way, it stops there and
prints why (`bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted` is the missing profile).

### 3. appOS and the host kit

Clone appOS onto the machine (apposd is its `packages/apposd`), then in the checkout:

```sh
pnpm install --frozen-lockfile
pnpm host:kit
node packages/apposd/src/cli.ts init --name "Your Name"
```

### 4. HTTPS in front

apposd listens on 127.0.0.1:8787 only. Pick how your devices reach it, and start it with that address as `--origin`.
Serve it on https's own port, 443: appOS's shell frames a host's broker page (`/dbat/frame`) only there, so on another
port an app's page can't get its token and says the host can't be reached.

- **Tailscale**, so only your own devices reach it. On the VM, with Tailscale installed and signed in:

  ```sh
  sudo tailscale serve --bg 8787
  node packages/apposd/src/cli.ts start --origin https://your-vm.your-tailnet.ts.net --always-on --local-network
  ```

- **A domain of your own**, open to the internet. Point the name at the VM, open ports 80 and 443 only, and let a
  proxy get the certificate. With Caddy, `/etc/caddy/Caddyfile`:

  ```
  apposd.example.com {
    reverse_proxy 127.0.0.1:8787
  }
  ```

  ```sh
  node packages/apposd/src/cli.ts start --origin https://apposd.example.com --always-on
  ```

  Anyone can then load the approve page, so the password is all that stands in the way. Make it long (see
  [Security model](#security-model)).

apposd answers as `--origin`, whatever address the proxy reached it at, so the proxy needs no extra headers. That's
been run behind `tailscale serve`; Caddy hasn't been tried.

### 5. Keep it running

A systemd user service, at `~/.config/systemd/user/apposd.service` (`%h` is your home folder):

```ini
[Unit]
Description=apposd, an appOS host

[Service]
ExecStart=%h/node/bin/node %h/appOS/packages/apposd/src/cli.ts start --origin https://your-vm.your-tailnet.ts.net --always-on --local-network
Restart=on-failure

[Install]
WantedBy=default.target
```

Then `systemctl --user enable --now apposd`, and `sudo loginctl enable-linger $USER` so it runs while you're logged
out and after a reboot. `journalctl --user -u apposd` shows its log.

### Size it to the machine

Each running file is a Node process of its own, held under `--box-memory-mb` (256), and at most `--max-boxes` (32)
run at once. On a small VM, pick `--max-boxes` so the two multiplied fit in its memory beside apposd itself: on a
2 GB VM, `--max-boxes 4`. A call past that many waits with `503 host-busy` until a file goes idle.

## Run it on a Mac

Node 24 or later from nodejs.org, `nvm install 24`, or `brew install node`, then `npm install -g pnpm@11`. Seatbelt
is built in, so nothing else is needed.

For your other devices, Tailscale's `serve` puts HTTPS in front of it, on port 443 (the only port appOS's shell
frames a host's broker page on):

```sh
tailscale serve --bg 8787
node packages/apposd/src/cli.ts start --origin https://your-mac.your-tailnet.ts.net --always-on --local-network
```

To keep it running across restarts, use a LaunchAgent at `~/Library/LaunchAgents/dev.apposd.plist`, with your own
paths, then `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.apposd.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>dev.apposd</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/node</string>
    <string>/Users/you/appOS/packages/apposd/src/cli.ts</string>
    <string>start</string>
    <string>--origin</string><string>https://your-mac.your-tailnet.ts.net</string>
    <string>--always-on</string>
    <string>--local-network</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>/Users/you/Library/Logs/apposd.log</string>
</dict>
</plist>
```

## Options

Run `apposd help`, `apposd --help`, or `apposd -h` to list the commands and their options.

- For scripted setup, pipe the password into `node packages/apposd/src/cli.ts init --name "Your Name" --password-stdin`.
  This requires a non-empty owner name.
- `--origin`: the address shells reach this host at. It defaults to `http://localhost:<port>`, or `http://localhost`
  on port 80. Every sign-in and proof is checked against it.
- `--always-on`: tells appOS this is a server that stays up.
- `--local-network`: tells appOS it's on your own network (a tailnet or your LAN), so apps opened on its files may
  reach it from the browser. Leave it off for a public address.
- `--listen` (127.0.0.1) and `--port` (8787): where it listens. Keep it on 127.0.0.1 behind a proxy on the same
  machine.
- `--box-memory-mb` (256) and `--call-ms` (10000): each box's limits.
- `--max-boxes` (32): how many files run at once.
- `--data`: where everything lives, mode 0700. The default is `~/Library/Application Support/apposd` on macOS, and
  `$XDG_DATA_HOME/apposd` (`~/.local/share/apposd`) on Linux.

`start` prints the address to add in appOS (Settings → Accounts → Add account → Custom). Add it by exactly that
address: appOS refuses a host whose sign-in names another one, so `127.0.0.1:8787` doesn't add a host that calls itself
`localhost:8787`.

`apposd devices` lists the shells signed in to this host, and `apposd revoke <device>` signs one out. A sign-in on
apposd's own pages isn't tied to a device, so signing any shell out (here, or by removing the account in appOS) also
ends every one of those and every app token cookie made from them: a lost laptop's apps get no new token. Your other
devices stay signed in; their apps ask for the password once more. `apposd passwd` changes the password and signs
every shell out as well. apposd's status page (`/`) signs you out of its pages.

`SIGTERM` (what `systemctl --user stop` and `launchctl bootout` send) stops accepting connections and gives active
responses up to `--call-ms` to finish. It then disconnects any streams still open, stops every box and keeps every file.

The shell lists file changes to the minute. The host owns each box's folder and may read it: when a box call ends,
apposd reads the change counter in the header of the box's SQLite (`boxes/<id>/liveworker.sqlite`), which SQLite
bumps on each commit, and it records blob-index changes on puts and deletes. A read-only call or a rolled-back
`storage.transactionSync` leaves the time alone. A commit counts even when the final contents are unchanged, for
example a raw SQL savepoint rolled back and then released. Writes made after a response has started streaming are
seen when another box call ends, or when the box stops.

Deleting a file takes it out of the file list immediately. apposd reports success once it has removed the file's
box and host directories. If disk cleanup fails, correct the filesystem error and retry the delete or restart
apposd. Startup retries unfinished deletions.

apposd keeps the newest 200 page error reports per app. It saves each batch and removes older reports in one
transaction. If either write fails, retrying the batch after fixing the storage error records each report once.

## Security model

| Who | Can | Can't |
| --- | --- | --- |
| A shell you approved | Act as you on this host, from its own origin, with its own key | Use its token from anywhere else, or without a fresh proof (5 minutes, once) |
| An app's page, in that shell | Call its own files here with a 10-minute token of its own | Use the token from another origin, reach another app's files, or do what only the shell does |
| An app's code (in a box) | Its own folder, `env.appos`, https to its listed hosts | Other files' folders, the host's records, your files, sockets, private addresses, appOS's own hosts |
| Anyone who can reach the port | See the sign-in page | Approve a shell without the password. One password check runs at a time, and after 5 wrong tries each try waits longer, up to 15 minutes. Send more than 16 KB to a sign-in or app token route, or make apposd fetch more than 4 client documents at once. |

The token stays with the host: a file's `fetch()` never sees `authorization` or `dpop`, and an app's answer can't set
`x-appos-*` headers. What an app writes (its log, its pages' error reports) reaches your terminal with control
characters shown as escapes, so it can't write your clipboard or forge a log line.

Known limits:

- A new device can read a kept bundle without signing in at `/apps/<hash>.swbn` or `/apps/<hash>.wbn`. GET serves
  the whole bundle or a single byte range. HEAD gives the full size. Someone who knows a public app's hash can tell
  whether this host keeps it.
- App tokens have been run end to end through appOS's production shell once, by hand, in Chrome on a Mac, with
  apposd behind `tailscale serve` on 443: sign-in, an app token, a new Markdown file, and typing into it. Safari, where
  the broker frame needs a tap for storage access, hasn't been run.
- Files on apposd can't be renamed or moved from appOS yet. appOS's shell offers that only for files in its own cloud
  and says "Files on <host> can't be renamed yet" for every other host.
- While apposd's own origin is on `localhost`, a sign-in may name a shell on any `localhost` port. apposd then reads
  that port's client document (a GET). That's appOS's dashboard in development; an `https` origin turns it off.
  Apps on appOS's development sandbox (`*.localhost:10032`) get app tokens then too, so whatever listens on that port
  can ask for any app's.
- Cookies don't keep ports apart. apposd and appOS's dashboard both on `localhost` set the same app token cookies, so
  using cloud apps and apposd's apps side by side in development may sign one of them out.
- An app token already handed out keeps working until it expires (10 minutes) after its device is signed out.

## Checking it

appOS commits no tests (AGENTS.md), so check a change to apposd locally. The type-check is in the repo:

```sh
pnpm -C packages/apposd typecheck    # builds the host kit, then type-checks apposd against it
```
