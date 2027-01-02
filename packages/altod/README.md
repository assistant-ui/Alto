# altod

**An Alto host you run yourself, on a Mac, a Linux machine, or a Linux VM at home or in the cloud: each live file
runs walled off in a box of its own.**

**Highly experimental.** Any 0.0.x version may change its options, its commands or how it keeps files without notice, so pin
an exact version and keep a backup of the data folder.

Alto opens an app's files on a host: the Alto cloud by default, or any host you add in Manage accounts. altod is
one you run yourself. Alto's shell signs in to it, sends it each app's signed build, and calls each file's
LiveWorker there. The LiveWorker is the app's own code, unchanged. altod runs it in a box that can't read your files,
reach your network, or see the other files.

## Install and start altod

altod runs on macOS and Linux with Node 24 or later. On Linux, you also need
[bubblewrap](#2-let-bubblewrap-make-its-namespaces).

**With npm**, install the `altod` command. The package bundles the host kit, so you don't need an Alto checkout or pnpm.

```sh
npm install -g @alto-os/altod
altod init --name "Your Name"  # asks for the password that approves Alto here
altod start                    # http://localhost:8787
```

**Alto's pages need altod 0.0.11 or later from its next releases on.** They reach a file over a WebSocket alone, which
earlier versions refuse. Files on an older altod then stay as they are, but don't open until you update it: run
`npm install -g @alto-os/altod` and start altod again. A file with a large state opens on a slow line from 0.0.12 on, in
an app built with `@alto-os/sdk` later than 0.0.22. With an older one, its pages can give up after 30 seconds.

**From an Alto checkout**, use pnpm 11 (`npm install -g pnpm@11`). Run these commands from the checkout root.

```sh
pnpm install --frozen-lockfile
pnpm host:kit
node packages/altod/src/cli.ts init --name "Your Name"
node packages/altod/src/cli.ts start
```

In a checkout, altod loads the host kit from `dist-host/`. Run `pnpm host:kit` again after each pull, or use
`pnpm -C packages/altod start` to rebuild the kit and start altod in one step.

A checkout doesn't install the `altod` command. If you're running from source, use
`node packages/altod/src/cli.ts <command>` from the checkout root wherever this guide says `altod <command>`.

Then in Alto: **Manage accounts → Add account → Custom**, type `http://localhost:8787`, and approve it on the page
that opens. `start` prints the exact address to type. To use it from your other devices, put HTTPS in front of it:
[on Linux](#run-it-on-linux-a-vm-a-server-or-a-machine-at-home), [on a Mac](#run-it-on-a-mac). Safari needs that on
this computer too when Alto is at `https://alto-os.com`: it lets no https page reach `http://localhost`.

## Where it runs

The box's walls come from the operating system: macOS's Seatbelt, or bubblewrap on Linux (the walls Flatpak uses).
Anything else is refused at `start`, before altod serves.

| Machine | Run so far |
| --- | --- |
| A Mac (Apple silicon) | macOS 26.2, Node 24 and 26 (nodejs.org's builds). Pinboard's box tests also pass in CI under Homebrew's Node |
| Linux on arm64: a VM, a cloud server, a machine at home | Ubuntu 24.04 in a VM, set up from fresh by the steps below |
| Linux on x64 | Ubuntu 24.04: Pinboard's box tests in CI; altod in an emulated x64 VM, where two timing checks missed at emulation speed |
| Other Linux distributions | Not tried. They need bubblewrap, and a kernel that lets it make user namespaces |
| A container (Docker, an unprivileged LXC) | Not tried. bubblewrap needs user namespaces, which Docker's default profile refuses; `start` then stops and says why. Run altod on the VM itself |
| Windows | Only inside a Linux VM (WSL 2 is one), which hasn't been tried |

## What it does

- **Speaks `alto-host/v1`**, the protocol Alto's shell uses for hosts other than the cloud (Alto's spec,
  `08-live-workers.md`, "Other hosts"). altod is its own OAuth server: you approve a shell with your password, the
  shell gets a token bound to its own key (DPoP), and only requests signed with that key, from that shell's origin,
  stand.
- **Runs only code a signed bundle carries.** Each build the shell sends is checked with Alto's own deploy checks:
  the signature, and the app's DID and its keys (did:key, or did:web fetched from its publisher). A build older than
  one altod already keeps is kept too, so a device that still has an older version of the app can open its files.
  A build its publisher withdrew is refused (`withdrawn`, 409): one below the lowest build its DID document allows
  (`minimumBuild`), unless it is kept here already and sent again. No new file is made on a withdrawn build either, and no file
  moves to one: a page on it is served by the build the file has. The same goes for a build below what a build kept here
  allows, or whose key the document no longer lists. For that altod reads the document at most every
  10 minutes, and goes by what it read last when it can't, also after a restart. The log then says so. Files that run such a build already go on.
  The no-downgrade rule is each file's: once a file has run, it never moves to an older build.
  Only a program that runs altod can put it on one ([`unstable_runBuild`](#inside-another-program-experimental)).
  altod runs the LiveWorker module out of a kept build, and nothing else. A download tries `<hash>.wbn` first.
  If it's missing, damaged, oversized, a link or unreadable due to permissions, the same request tries `<hash>.swbn`,
  the signed copy earlier hosts kept.
  altod checks the 64-digit build hash, signatures and file contents offline using the saved build and keys.
  It restores `<hash>.wbn` from a verified `<hash>.swbn` and leaves the older copy in place. If neither copy passes,
  the download returns 404. altod removes neither copy: a `<hash>.wbn` it can't use stays until a verified one
  replaces it.
  Any other read error fails the request and leaves the file alone.
  For an app without an update feed, `GET /files` lists the bundle URL as the app's `src`.
  A run uses the LiveWorker module (`<hash>.js`) directly when its hash matches the one saved at deploy.
  Otherwise, it tries the same recovery as a download. When a shell that runs the same build makes the call, altod also
  checks that the bundle is available for download. If it's missing and a resend could restore it, the call
  returns `bundle-unknown` (409) and the shell sends the build again. When `builds/` isn't writable, or a read
  fails in a way that can pass, a good module keeps running instead.
  With write access to `builds/`, altod restores a missing, damaged or unreadable module from the verified
  bundle on the next run, download or resend. If neither signed copy passes, the run returns `bundle-unknown`
  (409) and the shell sends the build again.
  If altod restores `<hash>.js` from a verified `<hash>.swbn` but can't write `<hash>.wbn`, the first run
  uses the repaired module. Downloads and resends fail with the write error, including those that share
  the repair or arrive during the retry delay.
  If a folder named `<hash>.wbn` blocks the download, altod still repairs the module and leaves the folder
  and its contents alone. Downloads return 404 and resends fail until you move the folder aside.
  If altod can verify `<hash>.wbn` but can't write `<hash>.js`, GET (including a byte range) and HEAD still
  work. altod prints the filesystem error code. Runs and resends fail with that error.
  Restore access to `builds/` or move a directory named `<hash>.js` aside. altod leaves that directory alone
  and retries the repair on the next download, run or resend.
  On a resend, altod leaves an intact `<hash>.wbn` in place for active downloads and replaces a damaged one
  before restoring the module.
  altod reuses the checks while both files are unchanged. It waits 10 minutes before checking a failed
  copy again unless that file changes. When a good copy can't be written back (no rights, a full disk), it waits 10 seconds
  before trying again, or less when the files or the rights on `builds/` change. Any change that can leave a damaged file must also repair the
  hosts already in that state.
  A file whose own build lost its files moves to the build the shell
  runs, unless the file has run and that build is older than its own: then it answers `build-gone` (409) until a shell
  that runs the file's build, or a newer one, sends it, since older code never runs on data a newer build upgraded or
  began to.
- **Gives each file a Pinboard instance and a box.** The instance (`@assistant-ui/pinboard`) starts on the first RPC
  or request to the app's `fetch()` and stops after 5 idle minutes, or sooner when another file needs its slot
  (`--max-boxes`). Reading file info (`GET /_info`) uses no box slot and works even when all slots are taken. The box
  (`@assistant-ui/pinboard/sandbox`) is a Node process the kernel walls in:
  - Its own folder holds its SQLite and is the only one it can touch.
  - `ctx.storage.sql.exec(query, ...values)` takes one value per SQLite parameter slot. Pass `null` for SQL `NULL`.
    `undefined` is `NULL` too. Strings, numbers and bytes keep their type. As in workerd, any other value is stored
    as its text (`true` as `'true'`), and a BigInt or a Symbol fails. For a flag, pass 1 or 0.
    Repeated names share a slot, and `?3` uses the third value. Only the last statement can take parameters.
    Missing or extra values stop that statement before it runs. Earlier statements may already have run.
  - SQL cursors return integers as JavaScript numbers, as in workerd. Values outside the safe range
    (`-9007199254740991` to `9007199254740991`) may be rounded. SQLite keeps the full 64-bit integer.
    Use `SELECT CAST(id AS TEXT) FROM items` to read it exactly.
  - `cursor.raw()` returns an iterator of arrays in column order. Its `map()`, `filter()` and `take()` helpers
    read from the same position as the cursor. After `cursor.raw().take(2).toArray()`, `cursor.next().value`
    is the third row as an object, if there is one.
  - On a `ctx.storage.sql.exec()` cursor, `rowsWritten` is the change in SQLite's `total_changes()` for the final
    statement, including writes with `RETURNING` and changes made by triggers. Workerd also counts index writes
    and schema writes, so its totals can differ. Node's SQLite does not expose rows visited. On altod, `rowsRead`
    counts the final statement's result rows. A `SUM` over three rows reports one, and a scan that returns no matches reports zero.
  - `ctx.storage.kv.list({ prefix: "note:" })` synchronously iterates matching `[key, value]` pairs in UTF-8 key
    order. Use `start` (inclusive) or `startAfter` (exclusive) for the lower bound and `end` (exclusive) for the
    upper bound. `reverse: true` visits the highest keys first, and `limit` caps the number of pairs returned.
    Finish consuming the iterator before starting another scan.
  - `ctx.storage.kv` keys are text, as in the cloud: `kv.put(7, value)` saves under `"7"`. altod used to save
    a whole number under `"7.0"`, `true` under `"1"` and `false` under `"0"`. A file that has such keys keeps them, and
    `kv.get("7.0")` reads one.
  - `ctx.storage.kv` lives in a table named `_cf_KV`, from the first `kv.put()` on. As in the cloud, an app's SQL that
    reads, changes or makes anything named `_cf_…` fails with `not authorized: SQLITE_AUTH`, though `sqlite_master`
    lists the table. An app that goes over every table there must skip those names. An empty `_cf_KV`, which an older
    altod made in every file, may be read and dropped; the next `kv.put()` makes it again.
  - What an app deletes is overwritten in the file, not only unlinked from its tables (SQLite's `secure_delete`), and so are
    altod's own notes of a file, such as a schedule's data and an attachment's name. `PRAGMA secure_delete` is refused the
    same way. What was deleted under an altod before 0.0.4 stays in a file's free space until SQLite uses that again. To clear it at once, stop altod and run
    `VACUUM` on the file's `liveworker.sqlite` and `host.sqlite`; an app can't. Copies and backups keep what was in them.
    A full-text table (FTS5) keeps a deleted row's words until the app runs its `optimize`, unless the app set FTS5's own
    `secure-delete` before.
  - `PRAGMA journal_mode` is refused the same way. At startup, the box tries to switch a file from write-ahead logging
    (WAL) back to SQLite's default mode, but another reader can keep it in WAL mode.
  - On Node 24.0 to 24.9, altod can't refuse any of this SQL, so run it on Node 24.10 or later. On an older one an app can
    turn `secure_delete` off for its own file, or change its journal mode. If it drops `_cf_KV`, its kv data is gone and
    each kv call fails until the file's box starts again.
  - It has no sockets, and its `fetch()` goes through altod, which sends only https to hosts the app's
    `alto.network` lists. Every address must be public, and altod connects only to
    addresses it checked. It asks the machine's DNS servers for them and doesn't read `/etc/hosts`. When a redirect crosses origins, altod
    drops cookies and custom headers. See [which headers it keeps](https://alto-os.com/docs/backends#outbound-requests).
    When altod decodes a `gzip` or `br` response, it drops `Content-Encoding`, `Content-Length` and the checksums for
    the compressed bytes (`Content-Digest`, `Repr-Digest`, `Digest` and `Content-MD5`). An app can then pass the body on
    with its headers. The box's response limit applies to the decoded bytes. altod keeps these headers on `HEAD` and
    304 responses. For HTTP 206 (Partial Content), it keeps them and passes on the exact bytes described by
    `Content-Range`. In local tests, workerd (Alto's cloud runtime) tried to decode 206 responses compressed with
    gzip or Brotli (`br`). Reading the body can fail if the range starts in the middle of the compressed stream.
    To get the same bytes on both hosts, use an endpoint that serves ranges uncompressed.
    If the server ignores `Range` and returns 200, altod decodes the body as usual. Any other encoding
    reaches the box as it was sent. In the cloud, an app sees `Content-Encoding` and `Content-Length`, and an
    answer of its own that says `Content-Encoding: gzip` or `br` is compressed for it. altod sends that body as it is.
  - It has memory and time limits. A box that crashes or passes a limit is started again on the next call. The calls it
    ended hear why in a sentence (`box-memory-limit`, `box-call-timeout`, `box-exited`, 503). The log has the details:
    what the box printed, the stack of an error from loading the app, its constructor or its `fetch()`, and what on
    this computer kept a box from starting.
  - What a method returns is at most 32 MiB as JSON, about as in the cloud: past that, the call fails with `rpc-error`
    (400). An answer from `fetch()` can be longer.
  - Its SQLite holds at most 256 MB, as in the cloud, or what `--storage-mb` says. A write that would grow it past
    that is undone and fails with `storage-full` (507). Reads, deletes and writes that don't grow it still work, so a
    full file can be cleaned up. Attachments have separate limits of 10,000 blobs and 1 GB in total per file.
  - Of `ctx`, a LiveWorker here has `storage`, with its `sql`, `kv` and `transactionSync()`. The cloud's other methods,
    such as `ctx.waitUntil()` and `ctx.storage.get()`, fail with an error that says only the cloud has them.
  - Writes with nothing but settled promises awaited between them are kept together or not at all, as in the cloud: a
    crash leaves no half of them. A wait for a timer, a `fetch()` or `env.alto` splits them. What an app answers or sends goes
    out once they are kept. If they can't be (a full disk, `INSERT OR ROLLBACK`), the call fails, the box ends and the next call
    starts it again.
  - To undo some of them on an error, use `ctx.storage.transactionSync()`. A raw `BEGIN` or `SAVEPOINT` fails, as in the cloud.
- **Streams answers.** A body reaches the caller as the app writes it, so Statewire's HTTP transport stays live
  through the shell. An open stream can outlast a call's time limit, and its box makes it on a tenth of a core. A stream ends,
  in an error, at its first chunk after the sign-in it was opened with ends: `altod revoke` or `passwd`, or for an
  app's own call, its token's 10 minutes.
  altod doesn't wait for a body's end to know its length, so a page gets no `Content-Length`, which the cloud sends for
  a body the app has whole. An answer to `HEAD` keeps the app's, as in the cloud.
- **Gives the app `env.alto`**: who's calling (you, as the owner, or as a viewer when the file is shown inside
  another app), people, blobs, a sealing key, and the origins its pages call from (`env.alto.origins`, which Statewire's origin check reads): the shells signed in, and the app's own
  page, on each origin one of its app tokens was handed to. altod keeps blobs and the key in a folder of its own beside
  the box's, which the box can't reach. When a shell or app page adds an origin on the same build, the next call
  updates `env.alto.origins` in the running box. Pending saves and open streams continue. If a shell origin is
  removed, the next call restarts the box without waiting, even if it also switches builds.
- **Runs an app's schedules.** `env.alto.schedule()`, `env.alto.cancelSchedule()` and `onSchedule()` work as in the
  cloud, from the same code: the same limits, keys, retries and at-least-once delivery, as the file's owner. Only the
  cloud's hourly caps on runs aren't here. A due schedule starts the file's box with no page open, on the build the file
  has: it never moves the file to a newer one. altod wakes at most 4 files at once.
  - Nothing runs while altod is stopped or the machine sleeps. What came due meanwhile runs once, however late: at
    altod's next start, or within about 10 seconds of the machine waking. For schedules that run on time, keep the
    machine awake. A handler cut off by altod stopping runs again after the next start.
  - When every box slot is in use (`--max-boxes`), a due schedule waits for a free one, and the log says so. It never
    cuts off a call or an open stream, so files left open in Alto can hold it up.
  - If the file can't run (its app fails at the start, its build or data is gone, altod may not write its folder, the
    disk is full), its schedules wait without using up a try. altod tries again after 5 seconds, then less and less
    often, at most 5 minutes apart, and the log says why, once for each reason. It also has a line each time an app's
    `onSchedule` fails.
- **Moves a file to a newer build** when the shell runs one. A new file starts on the build of the shell that makes
  it, even if altod keeps a newer one. Calls already in the box get until their usual deadline to finish.
  A streamed answer counts as finished at its headers, so an open stream can disconnect at the switch.
  New calls wait for the switch and the class's `onUpgrade(from, to)`. Even an older shell then gets the newer
  build. See [Recovering an upgrade](#recovering-an-upgrade) if the switch fails. A file shown inside another app
  is never moved from there: its calls get `409 upgrade-pending` until you open the file itself.
- **Keeps files on their app's newest build**, with no Alto open. Every 10 minutes altod reads the update feed of each app
  that has a file here: the one the app's DID document names, else its build's `alto.update`. It fetches the newest build
  the feed lists, checks it as one a shell sends, and moves each file of the app that has run to it. Feeds and builds are
  read from public https addresses only.
  - The file's folders are copied to `updates/<id>.undo/` first. Once the update went well, that copy takes the place of the one
    from the update before, in `updates/<id>/`, and stays there for 14 days, or until the next
    update or the file's deletion. Calls to the file
    wait meanwhile. Open streams end, and their pages connect again.
  - If the build doesn't start on the file, its `onUpgrade` included, altod puts the copy and the build before it back and
    doesn't try that build on the file again, for a shell that runs it neither. What the app did outside its file by then,
    such as a request it sent, can't be undone. What is no fault of the build's, such as a full disk, too little
    `--storage-mb`, a limit of its box or every box in use, is undone in the same way and tried again later, less and less
    often, at most 6 hours apart, and after altod starts again. Each such try runs `onUpgrade` again, with what it does outside
    the file, and closes the file and its open streams for as long as it takes. If altod stops in the middle, its next start puts the copy back.
  - A build whose backend may reach hosts the file's own build may not waits for you: open the file in Alto to take it.
  - altod keeps the builds its files run or may go back to, and the newest one each feed lists. Others go an hour after a
    shell last asked for them; a shell that still runs one sends it again.
  - The log says once why a file isn't on its app's newest build.
  - **An app that moved to another DID for good** is followed there, once Alto's public list says the move is committed and
    the old publisher's signature on it checks out. Its files and builds stay under the first DID here, both DIDs reach
    them, and Alto lists them under the newer one. From then on no file moves to a build
    signed as the older DID, and an Alto still on that DID opens the files there are but makes no new one (`409 moved`). If the newer DID already has files of its own here, the two stay apart.
    While that list can't be read, an app that isn't here yet gets `503 try-again`, as it may be one that moved.
- **Hands each app a token of its own** (the spec's "App tokens", with the kit's broker and record). An app's frame
  asks altod's broker page, framed by the shell, for a 10-minute token. It then calls its file at
  `/api/cloud/app/v1/actor/…` itself, so its data never passes through the shell. A token names one app and the origin
  it was handed to. It reaches that app's files only, and nothing only the shell may do (delete, share, and so on).
  Approving a shell with your password also signs you in on altod's own pages, which is what the broker needs. A
  shell you approved needs no second consent.
- **Lets an agent you approve use a file's own MCP server.** Alto's CLI signs in with a code, and you approve it on
  altod's `/device` page with your password, for one app. The agent then reaches `/mcp` on that app's files, if the app
  declares `alto.mcp`. The app's code sees you as the caller, with `via: "cli"` and the name you gave the agent. Its call
  runs on the build the file is on, and never moves the file to a newer one. See [Connect an agent](#connect-an-agent).

```
Alto shell ──alto-host/v1 (DPoP)──▶ altod ──▶ Pinboard instance "Doc-…" ──▶ box: the app's Doc class
app's frame ──/api/cloud/app/v1 (its app token)──▶ ┘
an agent ──/api/cloud/cli/app (its login's token)─▶ ┘
                                         │                                       └─ boxes/Doc-…/  (its SQLite)
                                         ├─ altod.sqlite  (owner, sign-ins, app token record and key, builds, files)
                                         ├─ builds/        (kept signed bundles, their LiveWorker modules)
                                         ├─ updates/Doc-…/ (its two folders as they were before its last update; Doc-….undo/ while one runs)
                                         └─ host/Doc-…/    (its blobs, sealing key and schedules: never the box's)
```

### Connect an agent

On the agent's machine, with [Alto's CLI](../cli/README.md) installed, attach a file by its address. That is the address
Alto shows with the file open, `https://alto-os.com/a/<app>/<file>`, with your host's in place of `https://alto-os.com`:

```sh
alto attach 'http://localhost:8787/a/did:web:alto-os.com:apps:slides/localhost:8787-Slides-…'
# Open http://localhost:8787/device?request=eyJpZCI6… and confirm the code WDJB-MJHT. Waiting…
alto slides                                   # lists the file's tools
alto slides add_slide --markdown '# Hello'    # calls one
```

Open that link and sign in with the host's password. The page shows the code, the app, and what the device calls
itself. If you started this and the code is the same, name the agent, type the password and approve. That covers every
file of the app on this host, also ones made later. Another app needs an approval of its own.

The sign-in lasts until it goes unused for 30 days, or you end it: in Alto's Manage accounts, or with `altod devices`
and `altod revoke <device>`. Its next request is then refused, as is one whose body is still arriving, and a stream it
has open ends at its next chunk. A tool call that runs by then runs on, and the agent gets no answer.

A tool call may run for ten minutes, as in Alto Cloud. After ten seconds altod tells the agent that it still runs, so that it
keeps waiting. Past ten minutes altod stops the file's box: the call fails, and pages open on the file reconnect. An update
of the file waits up to `--call-ms` for the call and then cuts it off; its deletion does so at once. Anything else an agent asks has `--call-ms` too.

One agent's tool calls run in at most a quarter of `--max-boxes` files at once (8 of 32, and always in one), so that
other files keep their turn. A call to one more file waits up to `--call-ms` for another to end, and is then told that it
didn't run. A call ends once its answer has been read to the end or cancelled.

### Recovering an upgrade

The build a file's data is from is noted in the file's own host-side `host.sqlite`, and `altod.sqlite` has it too. An app
can finish `onUpgrade` before altod can record the build in `altod.sqlite`, so the note is written first. If recording
it in `altod.sqlite` fails, the call fails. Fix the storage error and retry. Even after a restart, the next call
finishes recording that build before it reaches the app or upgrades to a newer build, and doesn't repeat the app's writes.

If the hook throws, the call fails with `upgrade-failed` and the next attempt runs the hook again. For an update that
ran out of room, start altod with a higher `--storage-mb` first. The app's writes
and the host's record are separate commits. If the host stops after an app write but before saving completion in
`host.sqlite`, or that save itself fails, the hook can run again. Write hooks so repeating a step is safe.

If you restore a file's folders after an interrupted update, the next call retries `onUpgrade` from the last completed
version. It uses the build that started the update, or the file's own if that is newer. If the host doesn't have the build
that started it, the call answers `build-gone` (409) until the owner's Alto sends that build or a newer one: an older one never
runs, as the interrupted update may have changed some of the data. An altod from before December 29, 2026 noted that build
without its version. Nothing tells which builds are newer then, so the file opens only once the host has that same build.

### Attachment storage and backups

A replacement's first part is written beside the one in use, and the old parts are deleted only once SQLite has
committed the index that names the new one. If the write fails, the old attachment stays readable and you can retry.

Unused parts left by a failed write or delete are listed in `blob_trash`. They take disk space but don't count
against quota. altod retries cleanup on the next write to that key or when the file reopens, even if the attachment
list is empty. It keeps any part the index names again. If the file's log shows a permission error, restore access
to the folder and reopen the file.

An attachment stream reads only the parts indexed when `blobs.get(key)` opened it. Later appends appear on the
next read. If you replace or delete the attachment while the stream still needs parts, the read fails. Call
`blobs.get(key)` again to read the current attachment.

If a part is missing or the byte count differs from `size`, the stream fails with the code `damaged`, even if it has already returned
some bytes. The remaining parts stay on disk. Restore the missing or damaged parts and call `blobs.get(key)` again.

**After a power cut** or a crash of the whole computer, a host still has all it answered for: what an app saved in a call,
a schedule, an attachment, a new file, a deletion, a new password, a sign-in, a sign-out. altod answers only once that is on
the disk. On a Mac that includes the drive's own cache, which takes about 15 ms for each call that writes, and longer for
an attachment or a schedule. What an app writes outside a call, as while it streams an answer, is sure once its next call is
answered. An update that was cut off is undone at the next start.
Keep backups all the same: a drive can lose what it said it kept.

**To back up a host, stop altod and copy its whole data folder (`--data`). To restore it, stop altod and put the copy in
the folder's place.** Each part holds what no other does:

- `altod.sqlite` (`apposd.sqlite` in an older folder): the owner, the sign-ins, the list of files and the builds' records.
- `boxes/<id>/`: what the app saved in the file, in `liveworker.sqlite`. Its `sqlite-tmp` is for SQLite's temporary files,
  which `--storage-mb` doesn't count, and is empty once the box has ended.
- `host/<id>/`: `host.sqlite` (the file's schedules, its attachments' index and which build its data is from),
  `blobs/` (the attachments' bytes) and `seal-key`, without which the app can't read what it sealed. Restore
  `host.sqlite` and `blobs/` together, from the same copy. A schedule that was pending in the backup is pending again,
  and runs at the next start if it is past due.
- `updates/<id>/`: a file's two folders (`box` and `host`) as they were before its last update, for 14 days. While an update
  runs, or if altod was cut off in one, `updates/<id>.undo/` has them as they were before that one, and altod's next start puts them back.
- `builds/`: the apps' code. Without it, a file opens again once a shell sends its build, or a newer one.

If an existing host's database (`altod.sqlite` or, on older hosts, `apposd.sqlite`) is shorter than 512 bytes,
altod refuses to open it regardless of what its `-journal` or `-wal` holds. If the database is at least 512 bytes
but ends partway through a page or has fewer pages than its header counts, altod opens it only if SQLite can
recover what's missing from the `-journal` or `-wal`: altod reads them itself, before SQLite opens the database and
rolls a `-journal` back. When altod refuses to open the database, it stops before
setting up tables and leaves the files as they are. Restore the whole data folder.
For a new host, use `init` with an empty folder.

If a file has run, altod refuses to open it when `liveworker.sqlite`, `host.sqlite` or `seal-key` is missing or isn't a
regular file. The same goes for a database shorter than SQLite's smallest page (512 bytes) or a `seal-key` that
isn't exactly 43 bytes long. Calls get `data-missing` (409), schedules wait, and the log names the affected path.
altod leaves the files in place. When only the key is missing, calls get `seal-key-missing` (409) instead. Then keep the
folders: a file's key never changes, so put back `seal-key` alone, from any backup of the file, with altod stopped. If a
program that runs altod [gives the key](#inside-another-program-experimental), start altod with that again.

A file that has never run gets its `seal-key` at its first start. If the key is missing or incomplete while anything else
is already kept for the file, altod refuses it in the same way: what is there may need the key it had.

If `boxes/<id>/liveworker.sqlite` is a symbolic link or has more than one hard link, altod refuses to start or update
the file (`box-start-failed`, 503). A link alone doesn't mean the data is damaged. Stop altod and use `ls -l` on the
file to check the link target or the link count just after the permissions. Keep the current database and any
`-journal`, `-wal` and `-shm` files together. `liveworker.sqlite` must be a regular file in the box's folder with a
link count of one.

Either database, when it has a short last page or fewer pages than its header counts, opens only if the `-journal` or
`-wal` beside it holds what is missing. altod reads them before SQLite rolls an interrupted write back, so a refusal
changes nothing on disk: the file stays closed and its schedules wait. A cut in `liveworker.sqlite` gives `box-start-failed` (503), and one in
`host.sqlite` gives `host-error` (500) with the path in the log. These length checks can't detect damage that leaves a
file the same size or bring back data a previous restore lost.

The app itself writes the `-journal` and `-wal` of `liveworker.sqlite`, so altod reads at most a tenth more of each than `--storage-mb`,
or than three times that during an update. If the main file is missing all or part of a page and altod can't verify
recovery within that limit, the file stays closed. Restart altod with a higher `--storage-mb` to retry the check.
If the main file is intact and the log exceeds the read limit, altod uses the size recorded at the last checkpoint
for the update.

**Stop altod before you restore any of this**, also for a file it doesn't open. Then replace the file's whole folders,
`boxes/<id>/` and `host/<id>/`, not single files in them: SQLite keeps an unfinished write beside a database, in
`-journal`, or recent writes in `-wal` and `-shm`, and an old one left there is written into the restored database and can
damage it.

A file's two folders say which build of the app its data is from. With folders from before an update, the next call runs
that update's `onUpgrade` on them again. With folders from a newer build than the file is on, altod moves the file to that
build, or, where it doesn't have it, answers `build-gone` (409) until an Alto that runs that build sends it: an older build
never runs on them. Folders that name their build without a version (an older altod wrote them so) open only once this
host has that same build: until it is sent, the answer is `build-gone`, even to a newer build. After that, a newer build
opens and updates the file as usual. Folders copied from another altod work the same way. Take both folders from the
same copy. After running an older altod on this data folder, start the new one once before you copy a file's folders:
the older one doesn't note its updates in them.

A copy made by an altod from before December 25, 2026 doesn't say which build it is from. After you update such an
altod, start the new one once, with the files' data in place, before you put folders from an older copy back. Until
then, and for a file that never ran, altod can't tell that they are older, and the app's newer code runs on data it
never updated. After it, a file with such folders doesn't open (`data-unknown`, 409): restore the whole data folder of
that copy instead. To bring back only the one file, start altod on that whole folder once, stop it, and take the file's
folders from there. Either way, that start runs every schedule in the copy that is past due, for all its files, so what
those do outside altod, such as sending a message, can happen a second time.

When restoring an older backup, a complete attachment can be read even if another attachment is missing parts.
Restore the missing parts to their original folder and restart altod. The next attachment read migrates the recovered bytes.

## Inside another program (experimental)

A server that already knows its owner can run altod in its own process, in place of altod's password and sign-in pages.
Everything named `unstable_` here changes without notice.

```ts
import { createAltod } from "@alto-os/altod";

const altod = await createAltod({
  dataDir: "/srv/me/altod",
  origin: "https://me.example.com",
  unstable_owner: {
    id: "u_me", // who apps see as their caller, and name in what they save: never change it
    name: "Me",
    hostCall: (file) => (file.app === INBOX ? (name, payload) => answer(file, name, payload) : undefined),
  },
});
altod.start();

// Your own door has checked who this is. `app` is what your check says, never what the request says.
const url = `https://me.example.com/alto-host/v1/actor/${id}/api/list`;
const response = await altod.unstable_asOwner(new Request(url), { app });
```

- **altod then has no door.** `altod.fetch` answers every request 404: there is no password, shell, app token or agent
  sign-in of altod's. Your program has the doors, checks each request, and passes it on with `unstable_asOwner`. When a
  sign-in ends while an answer streams, ending that answer is your program's job too.
- **`unstable_asOwner(request, caller)`** takes the requests a shell sends a host on `/alto-host/v1`: a file's calls, its
  deletion, a new file, a signed build (`PUT /bundles/<hash>`), the lists. It also takes `GET` and `HEAD` for
  `/apps/<hash>.wbn`, the address at which the list of files says a kept build is: pass that path on without a sign-in, or
  Alto on a new device can't load the app. Whoever knows a build's hash can then read it. Every `x-alto-*` header that says who is
  calling is dropped. Only these two are read: `x-alto-client-hash`, the build the caller's page runs, and
  `x-alto-role-cap: viewer`, which can only lower the role. Without the first, the call runs on the build the file has.
  A call to a file's MCP server, `/mcp`, runs on the build the file has too, whatever it names. Your program's own calls and
  its owner's reach it, and the app sees who is calling as on its other paths. One that only shows a file
  (`cap`, `x-alto-role-cap: viewer`) doesn't unless it is an agent's, and a screen's never does.
  Name the `agent` when you pass on an agent's call: without it the app takes the call for its owner's own, and can't tell
  that no person made it.
  A build sent once isn't here for good (see what altod keeps, above). On `409 bundle-unknown`, send it again, or name none:
  one that its publisher withdrew meanwhile isn't taken again (`409 withdrawn`), and a call that names none runs all the same.
  `caller` says the rest:
  - `app`: the DID of the app whose files the call may reach, its first one or the one it moved to. Another app's file is a 404.
  - `origin`: the web origin your door checked. The app sees it as `Origin`, and in `env.alto.origins`.
  - `agent`: the name of your agent it is from. The app sees `via: "cli"` and that name. An agent reaches a file, its
    `/mcp` too, and can't delete one, make one or move one to a newer build.
  - `cap: "viewer"`: the call runs as a viewer's, and reaches only a file. Pass it where your token says the page only
    shows a file, whatever the request says: that page can leave `x-alto-role-cap` out.
  - `screen`: your token says the page is a view or locked screen of the app (the kit's `DbatClaims.screen`). The call runs
    as a viewer's, on the build the screen was opened with and no other (`409 build-changed`), and reaches only that file's
    `_info` and the methods the screen lists.
  - `host: true`: the call is your program's own. The app sees the roles `owner` and `host`, and may trust it with more
    than its owner's page. Set it only on requests your program makes itself, never on one it passes on.
- **`hostCall(file)`** is asked each time a file opens. What it returns answers that file's `env.alto.host.call(name,
  payload)`; without it the file has no `env.alto.host`. Name and payload are the app's word, so check both. A viewer's
  or an agent's call can set off a host call too, and altod doesn't say whose it was: never take one as the person's wish. What you
  return goes to the app, and what you throw only to altod's log.
- **`sealKey(file)`** gives the key an app seals with (`env.alto.sealKey()`): 32 bytes as 43 base64url characters, always
  the same for a file. altod asks at each call and keeps it nowhere, so a copy of the data folder doesn't open what apps
  sealed. What you throw goes to altod's log, so never put the key in an error. Back the key up apart: without it nothing does. altod refuses a file that has a `seal-key` of its own as well
  (`two-seal-keys`, 409), and, should you later leave `sealKey` out, a file that ran without one (`seal-key-missing`, 409; give `sealKey` again).
  Without `sealKey`, altod makes each file a key and keeps it in the data folder.
- **`updates(app)`** says how an app's files follow its feed: `"same-hosts"` as above, `"all"` for a publisher you trust
  (a build that reaches more hosts is taken too), or `"none"`, which leaves them where a call puts them.
  While an update starts a file, every other call to it waits. So if its `onUpgrade` makes a host call that has your program
  call that same file, both wait until the start's time limit.
  **`keepsUpdateCopy(app)`** says whether the copy of a file from before its last update stays for 14 days, as it does
  unless this is given. Return `false` for an app whose people must be able to take something out for good: the copy then
  goes once the new build has started on the file, and one that is there already within about 10 minutes. While an update
  runs there always is one, as a build that fails is undone with it. Your own backups of the data folder are yours to clear.
  **`onUpdateProblem({ app, id, message })`** hears what the log says about updates, with `id` when it is about one file.
- **`altod.unstable_takeFile({ app, id, build, home, created, updated })`** takes over a file from another host. Put its
  folders in place first, `boxes/<id>/` and `host/<id>/` with their databases, and send its build (`PUT /bundles/<hash>`).
  If it throws, the file isn't here and the folders are as you put them.
  **`altod.unstable_leaveFile({ app, id })`** gives a file up and leaves both folders, for you to move away. altod runs on
  for its other files in both.
- **`altod.unstable_runBuild({ app, id, build })`** puts a file on a build that is kept here, an older one too, and answers
  `{ build }`. It is the way back from a bad build, for your program alone: no page, app or agent can ask for it.
  - The data stays as it is, also what the newer build changed in it. An older build gets no `onUpgrade`. When the file moves up
    again, `onUpgrade` runs again, from that older build.
  - The data from before the bad build is still in `updates/<id>/`, for what is left of its 14 days: going back leaves that copy
    alone (where `keepsUpdateCopy` is `false` there is none). The file's next update replaces it, so take it out before a repaired build
    arrives if you need it.
  - Each newer build altod has at that moment is held back: a page on one is served by the build the file runs, and the feed doesn't
    bring it, until you name one. One that is sent later is held too when it isn't newer than all of those. A build newer than
    all of them isn't held, so a repaired one reaches the file by itself.
  - While a file is held, its `_info` says so beside `running`: `held: { upTo, since }`, the newest build held back and since when. The
    log and `onUpdateProblem` say it each time the feed's newest build is one of them, once per start of altod.
  - A build its publisher withdrew is refused: one below the lowest build its DID document or a build kept here allows
    (`minimumBuild`), or signed with a key the document no longer lists. If the document can't be read, altod goes by what it read
    last, and says so in the log and in the answer (`unchecked`).
  - A build that reaches hosts the file's own build doesn't is run all the same, as you named it. The log names those hosts.
  - The folders are copied first. If the build doesn't start on the file, they are put back and the call throws.
  - It throws for a build signed as a DID the app moved from.
  - An altod before 0.0.3 on the same data folder knows no holds: a page or the feed moves the file up there.
    After a crash, start 0.0.3 or later on the folder once before you go back to such an altod: it removes the copy that an update cut
    off in the middle is undone with.
- `storageBytes` sets each file's SQLite limit (256 MB by default). The attachment limits are fixed at 10,000 blobs
  and 1 GB in total per file. Existing attachments stay readable even if a file exceeds either limit.
- The data folder is made at the first start. A folder that belongs to another user id, or that has files and no
  database, is refused. Without the program, `altod passwd` gives the folder a password.

## What it doesn't do (yet)

- **Live sockets for Statewire only.** A page's WebSocket to a file's Statewire (`/sw/ws`) ends at altod, which passes what
  comes on it to the file's `/sw/stream` and `/sw/frames`. Any other upgrade is refused (501). A request's body arrives
  whole; only answers stream.
- **No notifications** (`env.alto.notify()`), which Alto's spec also lists as not yet on other hosts. An app sets no
  alarm of its own, as in the cloud: it uses `env.alto.schedule()`.
- **One person.** Every file is yours, and there is no sharing.
- **Agents sign in through Alto's CLI only**, and reach a file's MCP server only. There is no browser sign-in for other
  MCP clients, no host actions (`alto host login`), no agent sessions, and no commands an app serves itself (Inbox's).
- **No open web.** A file can't be opened to people who aren't signed in.

## Run it on Linux (a VM, a server, or a machine at home)

These are the steps a fresh Ubuntu 24.04 VM was set up with. Every Linux machine runs altod the same way; on another
distribution, install the same packages with its package manager.

### 1. Packages and Node

A VM fresh from a cloud image installs packages of its own on first boot and holds apt's lock while it does, so wait
for that first. Ubuntu's own Node is too old (18 on 24.04), so take nodejs.org's build, checked against its published
sums:

```sh
cloud-init status --wait     # only on a VM made from a cloud image
sudo apt-get update && sudo apt-get install -y bubblewrap libatomic1 xz-utils curl
arch=$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/')
base=https://nodejs.org/dist/latest-v24.x
curl -fsSLO "$base/SHASUMS256.txt"
file=$(grep -o "node-v[0-9.]*-linux-$arch\.tar\.xz" SHASUMS256.txt)
curl -fsSLO "$base/$file" && sha256sum -c --ignore-missing SHASUMS256.txt
mkdir -p ~/node && tar -xJf "$file" -C ~/node --strip-components=1 && rm "$file" SHASUMS256.txt
echo 'export PATH="$HOME/node/bin:$PATH"' >> ~/.profile && . ~/.profile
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

### 3. Install and initialize altod

For a checkout, install Git (`sudo apt-get install -y git`) and clone Alto first. Follow the
[npm or checkout steps](#install-and-start-altod) through `init` if you haven't already.
Choose the HTTPS address below before running `start`.

### 4. HTTPS in front

altod listens on 127.0.0.1:8787 only. Pick how your devices reach it, and start it with that address as `--origin`.
Serve it on https's own port, 443: Alto's shell frames a host's broker page (`/dbat/frame`) only there, so on another
port an app's page can't get its token and says the host can't be reached.

Give altod a hostname of its own. A browser sends a name's cookies to every port of that name: anything else served
under the same name, on any port, receives altod's sign-in cookies with each request, and altod receives theirs. If the
machine's name already serves other things (a dev server, another app's dashboard), put altod on another name: a
subdomain of its own, or on a tailnet a second node or a Tailscale Service.

- **Tailscale**, so only your own devices reach it. On the VM, with Tailscale installed and signed in:

  ```sh
  sudo tailscale serve --bg 8787
  altod start --origin https://your-vm.your-tailnet.ts.net --always-on --local-network
  ```

- **A domain of your own**, open to the internet. Point the name at the VM, open ports 80 and 443 only, and let a
  proxy get the certificate. With Caddy, `/etc/caddy/Caddyfile`:

  ```
  altod.example.com {
    reverse_proxy 127.0.0.1:8787
  }
  ```

  nginx needs a certificate from elsewhere, such as certbot, whose paths these are. `/etc/nginx/conf.d/altod.conf`:

  ```nginx
  server {
    listen 443 ssl http2;      # without http2, a browser's seventh live page waits for another to close
    server_name altod.example.com;
    ssl_certificate /etc/letsencrypt/live/altod.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/altod.example.com/privkey.pem;
    client_max_body_size 32m;  # the largest app build; nginx's own limit is 1 MB
    location / {
      proxy_pass http://127.0.0.1:8787;
      proxy_http_version 1.1;  # or an answer cut short looks whole
      proxy_read_timeout 1h;   # or a stream quiet for 60 seconds is cut
    }
  }
  ```

  Live updates need no setting: altod's answers from a file tell nginx not to hold them back (`X-Accel-Buffering: no`).
  With either proxy, start altod with the name:

  ```sh
  altod start --origin https://altod.example.com --always-on
  ```

  Anyone can then load the approve page, so the password is all that stands in the way. Make it long (see
  [Security model](#security-model)).

altod answers as `--origin`, whatever address the proxy reached it at, so the proxy needs no extra headers. That's
been run behind `tailscale serve`, and behind Caddy 2.6.2 and nginx 1.24.0 with a self-signed certificate, not yet one
from Let's Encrypt.

### 5. Keep it running

Save this systemd user service as `~/.config/systemd/user/altod.service`. It assumes an Alto checkout in
`%h/Alto` (`%h` is your home folder). With npm, replace `%h/Alto/packages/altod/src/cli.ts` with the full
path printed by `command -v altod`. Keep the path to Node first.

```ini
[Unit]
Description=altod, an Alto host

[Service]
ExecStart=%h/node/bin/node %h/Alto/packages/altod/src/cli.ts start --origin https://your-vm.your-tailnet.ts.net --always-on --local-network
Restart=on-failure

[Install]
WantedBy=default.target
```

Then `systemctl --user enable --now altod`, and `sudo loginctl enable-linger $USER` so it runs while you're logged
out and after a reboot. `journalctl --user -u altod` shows its log.

### Size it to the machine

Each running file is a Node process of its own, held under `--box-memory-mb` (384), and at most `--max-boxes` (32)
run at once. On a small VM, pick `--max-boxes` so the two multiplied fit in its memory beside altod itself: on a
2 GB VM, `--max-boxes 4`. When every slot is taken and another file is called, the file that has been idle longest,
with no call and no open stream, gives up its slot. The call waits for that box to be gone, then starts its own. The
stopped file keeps its data and starts again on its next call, as after 5 idle minutes. A call or an open stream is
never cut off for this: when every file is in use, the answer is `503 host-busy` with a `Retry-After` header.
An app's own `503` streams like any other response and keeps its `Retry-After` header.

## Run it on a Mac

Install Node 24 or later from nodejs.org, with `nvm install 24`, or with `brew install node`. Seatbelt is built in.
Follow the [npm or checkout steps](#install-and-start-altod) through `init` if you haven't already.

For your other devices, Tailscale's `serve` puts HTTPS in front of it, on port 443 (the only port Alto's shell
frames a host's broker page on). If this Mac's tailnet name serves anything else, on any port, give altod
[a hostname of its own](#4-https-in-front):

```sh
tailscale serve --bg 8787
altod start --origin https://your-mac.your-tailnet.ts.net --always-on --local-network
```

To keep it running across restarts, save this LaunchAgent at `~/Library/LaunchAgents/dev.altod.plist` with your
own paths. The example uses an Alto checkout. With npm, replace `/Users/you/Alto/packages/altod/src/cli.ts`
with the full path printed by `command -v altod`. Keep the path to Node first. Then run
`launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.altod.plist`.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>dev.altod</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/node</string>
    <string>/Users/you/Alto/packages/altod/src/cli.ts</string>
    <string>start</string>
    <string>--origin</string><string>https://your-mac.your-tailnet.ts.net</string>
    <string>--always-on</string>
    <string>--local-network</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>/Users/you/Library/Logs/altod.log</string>
</dict>
</plist>
```

## Options

Run `altod help` (or `--help`, `-h`) to list the commands and their options.

- `altod init` takes your name from `--name` or the prompt. It collapses whitespace, drops invisible characters
  and keeps up to 100 UTF-16 code units without splitting a code point. It prints the name it saves.
- If two `altod init` commands share a data folder, the first to save the owner succeeds. The other exits with
  code `2` and leaves the owner and password unchanged.
- For scripted setup, pipe the password into `altod init --name "Your Name" --password-stdin`.
  If `--name` is missing or has no visible characters, `init` exits with code `2` before writing any files.
  To change the password, pipe the new one into `altod passwd --password-stdin`. Both commands read a single line
  with an optional final LF or CRLF. They keep leading and trailing spaces. Any other CR or LF makes the command
  exit with code `2` before creating an owner or changing the password.
- `--origin`: the address shells reach this host at. It defaults to `http://localhost:<port>`, or `http://localhost`
  on port 80. Every sign-in and proof is checked against it.
- `--always-on`: tells Alto this is a server that stays up.
- `--local-network`: tells Alto it's on your own network (a tailnet or your LAN), so apps opened on its files may
  reach it from the browser. Leave it off for a public address. An `--origin` on `localhost` says it by itself.
- `--listen` defaults to `127.0.0.1` when omitted. An empty or whitespace-only value makes `start` exit with
  code `2`. Keep the default behind a proxy on the same machine.
- For `--port` (8787), enter a number from 1 to 65535 using only decimal digits.
- `--box-memory-mb` (384) limits each box's resident memory, and `--call-ms` (30000) how long a box can take to load
  the app or answer a call (an agent's tool call has ten minutes). Pinboard's sandbox sets what they may be. `start` runs an empty box with them first, and
  won't serve if the sandbox refuses them or the box can't load and answer within them, saying why.
- `--max-boxes` (32) limits how many files run at once.
- `--storage-mb` (256) limits each file's SQLite database in MB (1,048,576 bytes each). A file over a limit
  you lowered still opens, reads and deletes. The cloud's limit stays 256 MB.
- `--data` is where altod keeps everything. The default is `~/Library/Application Support/altod` on macOS, and
  `$XDG_DATA_HOME/altod` (`~/.local/share/altod`) on Linux. One data folder per host, used in place and never
  renamed: a host made before the rename keeps its `apposd` folder. A database in `altod` takes precedence; if only
  `apposd` has one, altod uses that folder. Both default paths and the path you pass to `--data` can be symbolic
  links. altod checks the target folder's owner and permissions.
  If `altod` links to a missing folder, altod stops before looking in `apposd`.
  If `altod` has no database and `apposd` links to a missing folder, altod stops before `init` can create a second
  host. With `--data`, altod checks only the path you give it and stops if it links to a missing folder.
  Restore the linked folder (for example, reconnect the drive) or pass `--data` to use another folder.
  Only one altod runs on a folder: a second `start` on it, on any port, exits with code `1` before it touches a file
  or a box. The other commands work beside a running host. The running host holds `lock.sqlite` in the folder, and the
  system lets go of it when the host ends, even in a crash. Leave that file there: left over, it never stops a start.
  `init` creates the folder with mode `0700`.
  If it already exists, the account running altod must own it and its permissions must be `0700`. altod refuses
  to open the host otherwise and leaves permissions alone. For a folder dedicated to altod that you own, run
  `chmod 700 "/path/to/altod"` and retry. For a shared folder, give `--data` a private subfolder of its own.
  Keep the host's database in that folder as a regular file without symbolic or hard links. It is one file per
  host: `apposd.sqlite` in a folder made before the rename, opened in place, else `altod.sqlite`. altod never renames
  it. An earlier altod that stopped while moving it can have left both names linked to one file, which altod refuses
  to open. Stop all hosts and back up the folder. Remove `apposd.sqlite` only after verifying that both names are
  regular files with the same device and inode.
  If the names refer to different files, every command stops before changing either database, even if one is empty.
  Keep both originals and work on a copy of the entire
  folder. Once you've identified the database you want, move the other database and any matching `-wal`, `-shm`
  and `-journal` files out of the copy together. Run
  `altod devices --data '<copy>'` to check the sign-ins.
  For a new host, run `altod init --data '<empty-folder>'`.
  The commands altod's messages suggest can be pasted in any folder, once you fill in what is in angle brackets, like
  revoke's `<device>`. They name altod and your `--data` folder by their full paths, quoted for a terminal, as in
  `node '/Users/you/Alto/packages/altod/src/cli.ts' passwd --data '/Users/you/host data'`.

`start` prints the address to add in Alto (Manage accounts → Add account → Custom). Add it by exactly that
address: Alto refuses a host whose sign-in names another one, so `127.0.0.1:8787` doesn't add a host that calls itself
`localhost:8787`.

`altod devices` lists the shells and the agents signed in to this host, and `altod revoke <device>` signs one out.
Signing an agent out ends nothing else. A sign-in on altod's own pages isn't tied to a device, so signing any shell out
(here, or by removing the account in Alto) also ends every one of those and every app token cookie made from them: a
lost laptop's apps get no new token. Your other devices stay signed in; their apps ask for the password once more.
A sign-in on altod's own pages, and the app tokens it gives, also ends after 14 days without use, and 90 days after it
began in any case.
`altod passwd` changes the password and signs every shell and every agent out as well. altod's status page (`/`) signs
you out of its pages.

`SIGTERM` (what `systemctl --user stop` and `launchctl bootout` send) stops accepting connections and gives active
responses up to `--call-ms`, at most 5 seconds, to finish. It then disconnects any streams and uploads still open, stops
every box and keeps every file. A stop takes at most 8 seconds: what still runs then, such as a long `onUpgrade`, is cut
off as in a crash.

The shell lists file changes to the minute. When a box call ends, altod checks `boxes/<id>/liveworker.sqlite` without
locking it. It normally reads the change counter in the database header. While the file is in write-ahead logging
(WAL) mode, whoever put or kept it there, altod checks the commit counter in SQLite's `-shm` index instead.
A checkpoint alone leaves that counter unchanged. If altod can't read the index consistently, it keeps the last
good counter and may report an edit late or miss it. Leaving WAL mode counts as one edit.

altod also records blob-index changes on puts and deletes. A read-only call leaves the time alone, and so does moving
to a newer build whose `onUpgrade` writes nothing. A commit counts even when the final contents are unchanged,
for example a raw SQL savepoint rolled back and then released. altod checks at the response headers and again when
the body ends, fails or is cancelled. Later writes may wait until another call ends or the box stops.

Deleting a file takes it out of the file list immediately. altod reports success once it has removed the file's
box and host directories. If disk cleanup fails, correct the filesystem error and retry the delete or restart
altod. Startup retries unfinished deletions.

altod keeps the newest 200 page error reports per app. It saves each batch and removes older reports in one
transaction. If either write fails, retrying the batch after fixing the storage error records each report once.

## Security model

| Who | Can | Can't |
| --- | --- | --- |
| A shell you approved | Act as you on this host, from its own origin, with its own key | Use its token from anywhere else, or without a fresh proof (5 minutes, once) |
| An app's page, in that shell | Call its own files here with a 10-minute token of its own | Use the token from another origin, reach another app's files, or do what only the shell does |
| An agent you approved | Use the MCP server of one app's files, as you, with a login bound to its own key | Reach another app's files, or anything else of a file. Delete, share, list or make files, send a build, or move a file to one. Approve another agent. Be used from a browser: a request with an `Origin`, fetch metadata or a cookie is refused |
| An app's code (in a box) | Its own folder, `env.alto`, https to its listed hosts | Other files' folders, the host's records, your files, sockets, private addresses, Alto's own hosts |
| Anyone who can reach the port | See the sign-in page, and ask for an agent's code | Approve a shell or an agent without the password. Keep another agent from signing in by asking for codes: altod keeps nothing of one until you approve it. One password check runs at a time, with up to 4 more tries waiting their turn, and after 5 wrong tries each try waits longer, up to 15 minutes. Send more than 16 KB to a sign-in or app token route, or make altod fetch more than 4 client documents at once. |

A file shown inside another app (a widget on Alto's Home, `alto.embedFile`) is read-only: Alto marks its calls
(`x-alto-role-cap: viewer`), and altod runs them as a viewer, whose role the app's code sees. The mark only lowers a
role. On the page's own calls it is `@alto-os/sdk` in that page that sends it, as with Alto's cloud, so it keeps the app
around the file from changing it, not the file's own app. Where the app's token itself says the page only shows a file,
altod goes by the token, whatever the page sends. Where it says which locked screen of the app the page is, the page reaches
that one file's `_info` and the methods the screen lists (`calls`), on the build the screen was opened with.

The token stays with the host: a file's `fetch()` and `onMcp()` never see `authorization` or `dpop`. Nor do they see the
headers common proxies add about who is calling, such as your IP address (`X-Forwarded-For`) or the login, name and
photo `tailscale serve` sends. An app's answer can't set `x-alto-*` headers. Nor can it say where it ends on the
connection (`Content-Length`, `Transfer-Encoding`, `Connection`), or its text could pass for another file's answer.
What an app writes (its log, its errors, its
pages' error reports), a shell's address and what a device calls itself reach your terminal with control characters
shown as escapes, so they can't write your clipboard or forge a log line. altod logs at most 256 KB in 5 minutes (76 MB
a day) of what each file's app prints and its boxes' errors, as much of why each file's schedules failed, and as much of
each app's page errors, then says how many more lines it left out. A line of any of these is cut at 16384 characters.

Known limits:

- The storage limit is checked in the box, beside the app's code. It stops a buggy app, not a hostile one: code in a
  box can write files of any size in its own folder (with `node:fs`, `node:sqlite` or SQL's `ATTACH`) and fill the
  disk.
- A single SQL statement is checked after it runs, so until it's undone it can take more disk than the limit: 3 GB in
  one test, before `--call-ms` stopped it. After such a stop, the space is freed at the file's next call.
- While an app's update runs (the new build's constructor and `onUpgrade`), the limit is `--storage-mb` more than
  twice the database's committed size at the first try for that build. Pages still in the `-wal` count once, even
  if the app rewrote them many times. Retries use the same size even if a failed attempt wrote more. An update
  can copy a large table, and a file already over the limit can still be updated, opened and cleaned up.
- Cookies don't keep ports apart on any name: whatever else is served under altod's hostname, on any port, receives
  altod's cookies and can sign in on its pages as you. altod's hostname should serve nothing else.
- A new device can read a kept bundle without signing in at `/apps/<hash>.wbn`. GET serves
  the whole bundle or a single byte range. HEAD gives the full size. Someone who knows a public app's hash can tell
  whether this host keeps it.
- App tokens have been run end to end through Alto's production shell once, by hand, in Chrome on a Mac, with
  altod behind `tailscale serve` on 443: sign-in, an app token, a new Markdown file, and typing into it. Safari, where
  the broker frame needs a tap for storage access, hasn't been run.
- Files on altod can't be renamed or moved from Alto yet. Alto's shell offers that only for files in its own cloud
  and says "Files on <host> can't be renamed yet" for every other host.
- While altod's own origin is on `localhost`, a sign-in may name a shell on any `localhost` port. altod then reads
  that port's client document (a GET). That's Alto's dashboard in development; an `https` origin turns it off.
  Apps on Alto's development sandbox (`*.localhost:10032`) get app tokens then too, so whatever listens on that port
  can ask for any app's.
- On `http://localhost`, altod sets each of its cookies twice: as `__Host-…`, and under a plain name with its port
  (`altod_session_8787`), as Safari keeps no `__Host-` cookie from an http address. An https host sets only the first.
  Where a browser keeps neither, the password page says so.
- Cookies don't keep ports apart. altod and Alto's dashboard both on `localhost` set the same app token cookies, so
  using cloud apps and altod's apps side by side in development may sign one of them out.
- An app token already handed out keeps working until it expires (10 minutes) after its device is signed out.
- An agent's login needs a proof from its key, but the token it trades that for, up to an hour long, doesn't, as in the
  cloud. A copy of that token works for the same app's files until the hour is over or you end the login.
- A stream that sends nothing stays open, and keeps its file's box slot, after the sign-in it was opened with ends: a
  shell's and an agent's alike. It ends at its next chunk, or when the other side disconnects.

## Checking it

Alto commits no tests (AGENTS.md), so check a change to altod locally. Run the type-check from your Alto checkout.

```sh
pnpm -C packages/altod typecheck    # builds the host kit, then type-checks altod against it
```
