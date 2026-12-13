# appOS Desktop

appOS in an Electron window, plus built-in Terminal and Browser apps. A
prototype.

## Run

```sh
pnpm -C apps/desktop install # once: Electron, node-pty (own workspace, not the dashboard's)
pnpm dev & pnpm sandbox       # the dashboard (:10031) and the sandbox (:10032)
pnpm -C apps/desktop dev     # Electron on http://localhost:10031
pnpm -C apps/desktop demo    # Electron on the deployed demo instead
APPOS_URL=http://localhost:10141 pnpm -C apps/desktop dev   # any dashboard
```

`pnpm -C apps/desktop build` packages an unsigned macOS app at
`apps/desktop/dist/mac-arm64/appOS Desktop.app`. The packaged app opens the
deployed demo (`https://appos.assistant-ui.workers.dev`); `--url=<origin>` or
`APPOS_URL` overrides it. `pnpm -C apps/desktop smoke` starts it hidden, opens a
terminal through the real bridge, checks the shell answers, and quits.

## Releases and updates

`pnpm -C apps/desktop release` builds the next build number (the highest feed's + 1),
ad-hoc signs it, zips it, and writes `appOS-Desktop-0.0.1-b<N>.zip` and
`latest.unsigned.json` into `~/.appos/desktop-dl`; signing it (below) writes
`latest.json` and `appOS-Desktop.zip` (latest, for first installs) there.
The Mac mini serves that folder at
`https://mac-mini.taile68139.ts.net:10063/`. Flags: `--out=<dir>`,
`--build=<n>`, `--notes=<text>`, `--install=<path.app>`. The About panel
shows "0.0.1 (build N)". `pnpm -C apps/desktop icon` rebuilds
`build/icon.icns` from `build/icon.svg`.

The feed is signed, in a step of its own: `release` builds with no key in its
environment and writes `latest.unsigned.json`; then `nomos secret run
APPOS_DESKTOP_RELEASE_KEY -- node apps/desktop/sign-feed.cjs` signs it into
`latest.json` with the Ed25519 key whose public half `release-key.cjs` pins.
Only that script sees the key. A build installs only a feed one of
its pinned keys signed, so the feed's host can't name another zip or hash.

The packaged app checks `latest.json` (`{version, build, url, sha256,
notes, signature}`) on launch, every 30 minutes, and from "Check for Updates…" in the
app menu. A signed, newer build is downloaded, checked against its sha256, unzipped
and un-quarantined; then "Restart Now" swaps the running .app for it and
relaunches, and "Later" swaps it on quit (a detached `/bin/sh` script waits
for the app to exit). There is no Developer ID, so no Squirrel. Failures are
logged to `~/Library/Application Support/appOS Desktop/update.log` and only
shown for a manual check. For tests: `--update-feed=<url>` (or
`APPOS_UPDATE_FEED`), `--update-auto=1` (restart without asking),
`--update-interval=<s>`, `--user-data=<dir>`.

## Canvas

View → Tabs / Canvas (Cmd+1 / Cmd+2) switches the layout; the web build has
tabs only. The canvas is full-window: open apps are windows on a zoomable
plane, with no header. Home is a launcher over it: Cmd+K (unless a window
has the keyboard) or the appOS button at the top left. Type to filter,
arrows to move, Enter to open; what it opens becomes a window at the
centre of the view. The appOS menu is in the launcher too. The page keeps
the choice and reports it back, so the menu's checkmark follows the focused
window.

The canvas is also a whiteboard. The toolbar at the bottom has Select (V,
the default: windows work as usual), Text (T), Pen (P), Rectangle (R), Arrow
(A) and Eraser (E); Escape goes back to Select, Delete removes the selected
note, Cmd+Z / Cmd+Shift+Z undo and redo. Notes sit under the windows in
world coordinates, so they pan and zoom with them. Double-click empty
canvas to write there (Escape or a click outside ends it); double-click a
text to edit it; drag a note to move it, its corners to resize. A rectangle around
windows is a frame: moving it moves them. Its last button picks the
background: Plain, Whiteboard, Paper or Desk. Notes and the background are
kept in localStorage (`appos:canvas-notes`), like the layout.

Right-click inside a frame → Share… shares it live with anyone who has the
link; window previews come from
`shell.capture` (main.cjs `shell:capture`, the page's own pixels) and the
Browser's snapshots.

Drag a folder from Finder onto the canvas and it becomes an icon there (a
file works too). Drag it to move it. Double-click it, or right-click → Open
in Terminal, for a terminal in that folder; the menu also has Reveal in
Finder and Remove from Canvas. Icons are kept in localStorage
(`appos:canvas-icons`).

## Terminal

Terminal is an app on Home (pinned after your apps). With none open it
starts one; otherwise its launcher lists the open terminals, with New. Each
terminal is a tab (Tabs layout) or a window (Canvas layout), running your
login shell (`$SHELL -l`) in your home directory, `TERM=xterm-256color` with
truecolor. Copy and paste are Cmd+C / Cmd+V; Cmd+K clears. Closing the tab or
window ends the shell; reloading or switching layouts reattaches with the
output so far. The icon only shows inside the desktop app (the bridge is there).

## Browser

Browser is an app on Home next to Terminal (desktop only). Each one is a tab
or canvas window with back, forward, reload and an address bar (a URL, a
host, or words to search). The page's title names the tab; links that open
a window open a new Browser. Pages run in `WebContentsView`s that main lays
over the pane, in their own session (`persist:appos-browser`), so cookies
and storage stay apart from appOS.

Native views draw above the page and don't take CSS transforms, so the pane
sends its on-screen rect and the canvas zoom becomes the page's zoom factor.
They also can't move in sync with the DOM: while the window moves (a drag,
resize, pan, zoom or minimap jump) the view hides and the pane shows the
page's latest snapshot, a DOM image that moves with the window, and the view
comes back in place 120 ms after the window stops. Snapshots are JPEGs at
the view's size in points, taken ahead (after loads and moves, on a press or
wheel in the shell, every few seconds while live).
Otherwise (another tab, an unfocused window, one pushed up under the header,
under 25% zoom, a menu or dialog open) the view hides and the pane shows a still taken
as it hid. Closing the tab or window ends the page; a reload reattaches.
`pnpm -C apps/desktop smoke` also loads example.com in a view, checks the page
can't see the bridge, and times a snapshot (on a locked or headless Mac,
which can't capture, only the encode).

## Security

The only privileged capability is the shell, and only the appOS shell page can
reach it:

- `preload.cjs` exposes `window.apposDesktop` only when the top-level page is
  on the configured appOS origin. Preloads never run in subframes.
- `main.cjs` checks every IPC call again: it must come from the main frame of
  a window this app created, on the appOS origin. Anything else is dropped.
- `contextIsolation` and the renderer sandbox are on; `nodeIntegration` is
  off. Pages see only the small bridge, never Node or `ipcRenderer`.
- Apps run in sandboxed iframes on their own origins (`*.localhost:10032`,
  `*.apps.auiusercontent.com`). They cannot read the parent's globals, and the
  dashboard never forwards app messages to the bridge. The Terminal is shell
  UI (`workers/dashboard/src/terminal`), not an app bundle, so no app code ever holds a pty.
- Browser pages have no preload (never the bridge), run with
  `contextIsolation` and the sandbox on in their own partition, may only
  navigate to http(s), and get no permissions but fullscreen. Only the shell
  page can create, move or drive them (same sender check as terminals).
- A dropped file's path comes from the `File` itself (`webUtils` in the
  preload), and main remembers it (`dropped-paths.json` in userData). A
  terminal's cwd must be one of those folders and still exist; anything
  else is refused. Paths are only ever a cwd or revealed in Finder, never run.
- `window.open` and links out of the shell open in the default browser;
  from a Browser page they open a new Browser window.

Point `APPOS_URL` only at a dashboard you trust: whatever that origin serves
can open shells.
