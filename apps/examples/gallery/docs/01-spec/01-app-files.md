# App files

An appOS app is a signed Web Bundle (`.swbn`): a static web app packed into one file and signed by its DID. See [Signing and identity](02-signing.md).

## Apps and files

There is no install step. An app is code; its data is in files. Home shows your apps: you go through the app you want to use, and the app knows best how to show and group its files (a photos app shows all its photos at once instead of a picker per photo).

- **Decision (Nov 20):** app-centric. Home shows apps, and opening one goes straight into it. This reverses the files-first Home of decision 19. Where data lives is in each app's App info and in the Files app, which Home's dock keeps (Dec 14: Home's Recent files view went).
- **Decision (Dec 7):** a file-based app opens on a start page where you pick or make a file (AUI-744). This replaces "no sheet in between" for apps with `appos.extension`.
- **A file is a LiveWorker** on one of your hosts ([LiveWorkers](08-live-workers.md)), or a file on this device. The **Files app** (in Home's dock) lists them from every host the shell is signed in to.
- **Open a file** and its app opens on it, in a tab.
- **Files from other devices**: a host lists every file with its app (`GET /files` on a host, `/api/cloud/actors` in the cloud: `{ did, name?, src }`, `src` the app's `.swbn` or update feed). The Files app shows them even when the app isn't on this device yet; opening one gets the app from `src` (only if it is that DID), then opens the file. Until then, its menu has only **Remove from Files**, and **Close to the web** for a file open to it.
- **Open an app** (from Home, Apps, the canvas launcher, the App Store or an install link):
  - A **file-based app** (one with `appos.extension`) goes to its tab when one of its files is open. Otherwise it opens its **start page** in a new tab. The shell draws the page, so apps need no code for it.
  - The start page shows the app's icon, name and description (the manifest's `description`). At the right end of that header (below it where the page is narrow) are **Open…** and **New file**, the shell's dialogs ([Open and New](#open-and-new)).
  - **Recent** lists the app's files opened on this device, newest first, up to 8, each with its host and when you opened it.
  - **All files** lists every file of the app on every host and this device, by name, each with its host and folder, and "Shared" when someone else is in it. A filter appears past 10 files.
  - A home file comes first in each list, marked Home. It has focus (else the first file does), so Enter opens it. With no files yet there is only New file, and a line saying where a new one is stored.
  - Picking or making a file turns the tab into that file, in the same place (on the canvas, the same window).
  - **Any other app** opens on its home file, if it has one. Otherwise it opens the file or workspace you used last (opening or switching to its tab counts), or a new one.
  - A file opened from the Files app, App info, a link or a reload opens directly, with no start page.
- **App info** (an app's menu) lists the app's files: name, where each is stored (this device, the appOS cloud or a host, shared with you or by link), its size when the host reports it (the appOS cloud does), and when you last opened it. Open one, or New.
- **Open** a share link, or a `.swbn` opened with appOS, and it just runs, in a tab. Its file is in the Files app from then on.
- **Apps load from where they are published.** An app from a URL (the App Store, an install link, Open by URL, a share link, a file from another device) is read from its URL file by file, by HTTP Range requests, each file checked against the bundle's signed list; nothing is downloaded or stored whole. "Installed" means the app is in your apps, remembered with its URL and its own origin. Its updates are what its URL or feed serves, checked the same way, never older than a build that ran. Offline, it opens once it has run on this device, with the files it read then; a file it never read says that you're offline. Only a bundle with no URL (dragged, `appos push`, `appos.install`) or one signed before signed file lists is stored whole, and such an app moves to its URL, giving up the stored copy and keeping its data, as soon as it is installed or updated from one. Saving apps whole for offline use is for desktop shells, later.
- **Drag** a `.swbn` onto appOS to get the app. An unsigned `.wbn` works too: it is signed on this device and becomes an app of your own. From a URL: `/?install=<url-of-bundle>` (the URL must allow cross-origin requests).
- **From another app**: `await appos.install(bundle)` hands appOS a signed bundle's bytes, an `ArrayBuffer` of up to 32 MB that the call takes over. appOS asks in its own prompt, "Install <name> from <app>?". Install and open installs it and opens it in a tab, and the call answers `{ name, did }`; Cancel rejects with CloudError `declined`. Unsigned bundles are refused (`unsigned`). The new app is like any other: its own sandbox, its own data. Bakeoff's Play installs an app an agent built this way.
- **Delete** a file: right-click it, long-press it on a phone, or press Delete on it. One confirm, Cancel first.
  - A file you own on a host is deleted there, for everyone who has access. In the appOS cloud it goes to **Trash** for 30 days (Home's dock → Trash, or Files → the host → Trash: Restore, Delete forever, Empty Trash), then for good. On other hosts it goes now.
  - A file shared with you can't be deleted: **Remove from Files** hides it on this device. Opening it again brings it back. To be off it everywhere, **Leave** it in its Share sheet ([Share](08-live-workers.md#share)).
  - A file on this device goes with its data. A workspace goes alone: its files stay.
  - A home file can be deleted. The next file New makes of the app on that host is its home file again (an app without `appos.extension` makes it the next time it opens).
  - A host that refuses (not the owner, offline) leaves the file, with its error under it. A file on a host the shell isn't signed in to says "Sign in to <host> to delete".
- Remove an app (in Apps) to delete its files on this device and its code. LiveWorkers stay on their hosts, and so do its grants: Settings → App permissions still lists them, to turn off.
- **Names and folders** belong to the host, like a filesystem's: a name is unique in its folder by name alone (not its app), and a new file takes "Draw", "Draw (2)", …. Folders only organize; sharing is per file, and there are no shared folders. The appOS cloud keeps both; other hosts and this device list files at the top for now ([Cloud backends](04-cloud.md), workers/cloud/drive.ts).
- **A file's type is its app** (its DID), as a MIME type is: that decides what opens it. `appos.extension` in the manifest (`"md"`, `"board"`: 1 to 16 lowercase letters or digits) is only shown after the name, dimmed. It is never part of the name.
- **A file's address** is `https://<host>/<owner's handle>/<folders>/<name>`, with the extension or without (`…/simon/notes/plan` and `…/simon/notes/plan.board` are the same file). It opens the file for its owner and the people it is shared with; anyone else finds nothing there, as at an address that names nothing. Rename or move it and its address changes. **Copy link** in Files copies it.

### Home files

```json
{ "name": "Life Board", "appos": { "home": true, "actors": { "Board": { "main": "board.js" } } } }
```

- `appos.home: true`: the app has one home file per user, named after the app.
- A file-based home app opens on its start page, its home file first, one key away (above). An app without `appos.extension`, opened from Apps or an install link, opens on its home file: the default host's, else the one another host has. If no host has one yet, the shell makes it on the default host (`appos.liveWorkers.create` of the first LiveWorker class, marked as home).
- **New** makes the app's home file on the host picked there when that host has none of it yet (a file of its first LiveWorker class); on a host that has one, New makes an ordinary file. So a home file can live on any host the user picks: opened from Apps, the default host's comes first, else the one another host has.
- A home file is an ordinary file. It is in the Files app like any other, and the app can still make more files.
- Without the flag, an app opens its last-used file, or a new one, as above.
- Later: an app that opts in shows its home file from every host in one view.

### Open and New

```js
const picked = await appos.files.open(); // { ids: [id] } or null
const many = await appos.files.open({ multiple: true }); // { ids, workspace } with appos.multiple
const board = await appos.files.open({ kind: "Board" }); // only files of the app's Board class
const made = await appos.files.create(); // { id } or null: the New dialog
await appos.newLiveFile(); // the New dialog, then the file opens in its own tab
```

- The shell draws both dialogs, never the app, so a sandboxed app never sees the user's file tree: it gets only the file the user picked or made, as a browser's file picker works.
- Both dialogs browse the same way: your hosts (when there are several), then a host's folders under breadcrumbs, then this app's files there. They start where you last made or picked a file of the app on this device, else at the default host's top. The arrow keys move through the list, Right or Enter goes in, Left goes up.
- **Open** shows this app's files with the person's role. A file's type is its app, so only this app's files show. `kind` narrows them to one of the app's LiveWorker classes. **New…** turns it into New.
- **New** takes a name (the app's name to start, selected, with the app's extension after it for show), a folder, and Create. **New folder** makes one there and goes in. The app's files there show dimmed. The cloud names the file uniquely in that folder ("Plan (2)" when "Plan" is taken). A host without folders or names yet lists its files at the top and names new ones after their app. `appos.newLiveFile()` goes through it for apps with LiveWorkers, then opens the file in its own tab; apps without LiveWorkers, or with no host to make one on, get a file on this device as before.
- `appos.placement: "server"` in the manifest says the app's files work best on an always-on server (a git server, an MCP server); with no placement there's no preference. When New is on a device, it says so (agents reach the file only while that device is awake, and services like ChatGPT can't reach it at all) and offers **Create on server**, the default, which makes the file on your first server host instead, and **Create here anyway**. A server is the appOS cloud or a host that says it's always on in its sign-in metadata (`appos_always_on`, workers/dashboard/src/lib/live-workers/host-client.ts). Any other host is a device.
- The Files app's **New file** uses the same dialog at the folder it shows, with the app to pick too; the file opens in that app.
- A file's name is its name on its host (the cloud's Drive), else what its LiveWorker's `title()` method answers, else its title in the Files app, else the app's name.
- The app gets only what the user picked or made there. `appos.liveWorkers.list()` still lists the app's own files.

### List and Recent

```js
const mine = await appos.files.list(); // [{ name, folder, host, updatedAt?, openedAt?, shared, address }]
const work = await appos.files.list({ folder: "Work/Plans" }); // "" for the top
const lately = await appos.files.recent({ limit: 5 }); // opened on this device, newest first
await appos.files.open(mine[0].address); // opens it in its own tab
```

- An app may show its own files in its own UI: a home list, Recent, a sidebar. CodeStorage's Repositories and Draw's Boards do.
- **The rule.** An app lists only files of its own type (its DID) that the person can reach, and only what they are. Other apps' files reach it only through the shell's Open and New dialogs.
- `list()` is this app's files the person owns or that are shared with them, on every host the shell is signed in to and this device, by name. A file on a host is listed only while that host lists it for them, so one they lost access to, or one on a host that doesn't answer, isn't. `folder` narrows it to the files in one folder, by its path. Workspaces aren't files: the files they name are listed.
- `recent()` is the ones the person opened on this device, newest first (when its tab opens or is selected; made counts). `limit` is 10 unless set, 50 at most.
- Each file has its `name`, its `folder` (the person's folders on its host, as a path; "" at the top and for a file someone shared with them), its `host` as people read it ("appOS cloud", "This device", a host's name), `updatedAt` (when it last changed, to the minute, where its host keeps that: the appOS cloud does), `openedAt` (when they last opened it here), `shared` (someone besides its owner is in it, it is someone else's, or it is shared by link) and its `address`.
- Never its data, a LiveWorker's id or a live file's id. `address` is the file's address where it has one (the appOS cloud), which changes when it is renamed or moved; a file without one yet (another host, this device) has a stand-in, `appos:file:…`, made from its app and id but not the id. List again rather than keeping addresses.
- `open(address)` opens the file in its own tab, as App info does; the app's frame there gets it from `appos.liveFile()`. The shell opens it only after finding that address among this app's files the person can reach now. Any other address (another app's file, one they can't reach, one that names nothing) rejects with `no-file`, the same answer for each.
- New stays the shell's: `appos.newLiveFile()` or `appos.files.create()`.

### Workspaces

- `appos.multiple: true` in the manifest: the app opens several files at once. Its picker picks several.
- Picking several saves a workspace: a small file on this device that names the LiveWorkers, on any hosts. No app code.
- Home shows the workspace instead of its files. Opening it opens the app with them all: `appos.liveFile().actors`. The app merges them.
- Single-file apps are unchanged.
- Later: workspaces on a host, so they reach your other devices.

Opening the same DID again updates the app and keeps its data. A share link `/a/<did>` with no LiveWorker finds the app in the appOS cloud or through its DID document's update feed (an `AppOSUpdates` service).

## The Files app

Files is an app in the App Store (`apps/files`, `did:web:appos.assistant-ui.workers.dev:apps:files`), not part of the shell. It is a file manager for your hosts: first the hosts (this device, the appOS cloud, then each saved host, empty ones too); double-click one to see its folders and files, as the host keeps them; double-click a folder to go in, a file to open it in its app. Breadcrumbs, icons or a list (kind, size, when opened), sort by name or date.

- **Rename**, **Move to…** (or drag onto a folder or a breadcrumb), **Share…**, **Copy link** and **Delete** on a file's menu (right-click, "…", or F2 and Delete). Only the owner renames, moves, shares and trashes a file; for anyone else Delete removes it from their view, and it stays theirs.
- **Duplicate** on a file you own in the appOS cloud: a copy beside it, named like "Plan (2)". **Fork into Mail…** for each [fork](02-signing.md#forks) of the file's app that you made on this device: the copy becomes a file of the fork, after appOS asks "Fork Plan into your fork of Mail? You made this fork on this device. It will read everything in Plan." An app that only says it was forked from Mail (its `appos.heritage`) is never offered. Either way the file itself stays as it is, and its sign-ins and the people it is shared with aren't copied ([Forking a file](08-live-workers.md#forking-a-file)).
- **New folder**, and rename, move or delete a folder (an empty one), on a host that keeps folders.
- **Trash** per host (the appOS cloud): Restore, Delete forever, Empty Trash.
- A people icon marks a file someone besides its owner is in.

```js
const { hosts, files, folders } = await appos.files.all(); // the Files app only
await appos.files.openInApp(files[0].key);                 // opens it in its own app, in a tab
await appos.files.rename(key, "Plan");                     // "name-taken" when the folder has one
await appos.files.move(key, folders[0].id);                // "" for the top
await appos.files.delete(key, { expect: "trash" });       // "trash" | "delete" | "remove"; "changed" if it would now do another
await appos.files.share(key);                              // the shell's Share sheet
await appos.files.fork(key);                               // a duplicate; resolves to its name
await appos.files.fork(key, { into: file.forks[0].did });  // into a fork of its app; appOS asks first ("cancelled" on no)
const trash = await appos.files.trash();                   // then restore(key), purge(key) or emptyTrash()
await appos.files.folders.create("cloud", "Work");         // rename, move, delete
```

- `appos.files.all()` is read-only: each file's key, title, app (DID, name, icon, extension), host, folder, address (`url`), where it is stored, size, when it was opened, the user's role, and whether it is shared; each host's folders. Never its data, link keys or tokens. The Files app's own files are left out.
- `appos.files.fork(key, { into })` copies a file on its host. Only the owner of a file on the appOS cloud forks it. `into` is the DID of a fork of the file's app that the user made on this device (appOS keeps that record as it makes a fork; `appos.heritage` doesn't count), one of the file's `forks` (`[{ did, name }]` in `appos.files.all()`); any other app is refused with `not-a-fork`. The Files app only asks: appOS shows the question itself and makes the copy.
- `appos.files.delete(key, { expect })`: `expect` is what the menu showed the person. When the shell would now do something else (the file's app was installed in another tab meanwhile), it does nothing and rejects with `changed`, `details.kind` saying what Delete does now; Files asks again with that. Without `expect` it just does it.
- `appos.files.openInApp(key)` asks the shell to open the file in its app, as App info does. It gives the caller nothing. The other calls change only where a file is and what it's called, through its host, which enforces who may.
- Only the Files app's DID gets any of these; every other app gets `forbidden`. There is no prompt and no grant in Settings: the shell gives it by DID, and the DID is a did:web on appOS's own domain, so only appOS's key signs a bundle that passes as it.
- Why an app, not a built-in: it shows the capability model can carry a system view (a signed DID, a scoped read-only API), and it ships and updates through the store like any app.

## Apps from a URL

An app doesn't have to be a bundle. "Open by URL…" in Home's Add menu takes the address of a web app whose page links a web app manifest (`<link rel="manifest">` with a `name`). It runs in the same sandbox as any app:

- Its origin is `<label>.apps.auiusercontent.com`, where the label is the hash of its URL (origin and folder path, like `https://example.com/app/`) and the origin of the page it runs in (appOS's). Its identity is that URL, shown as "Hosted by example.com".
- There is no signature. appOS serves whatever that server serves now. There are no updates to install and nothing to download.
- Its files are in the Files app like any other.

What works, and the limits:

- **Files from its server.** Each path on the app's origin is fetched from the same path on its server, through the sandbox's proxy: GET only, https on port 443 to a public host, 10 MB per file, 20 s, redirects only on that server.
- **Web app files only.** HTML, JavaScript, CSS, JSON (manifests too), wasm, images and fonts. Other types (video, audio, plain text, archives, downloads) get 415; serve them from your server's own URL with CORS.
- **Rate limits.** About 120 requests a minute from one visitor to one app server, and 600 a minute to one app server from everyone. Over that, requests get 429 for up to a minute.
- **No cookies.** None are sent to the server, and none it sets are kept. Sign-in that relies on the server's cookies doesn't work.
- **API calls** to relative URLs only work for GET. Call your API at its full `https://` URL, with CORS, for anything else.
- **No appOS cloud backend.** Backends come only with signed bundles.
- Pages that need their own service worker or their own origin's cookies won't work as they do on their own domain.

## Files in your app

Every file of an app runs on the app's one origin, so local files share its storage. Keep them apart by the file's id:

```js
import { appos } from "@assistant-ui/appos";

const file = await appos.liveFile();        // { id, kind: "local" | "cloud", primary, actor?, title? }
const key = file?.primary ? "notes" : `notes:${file.id}`;
appos.onLiveFileRemoved((ids) => ids.forEach((id) => localStorage.removeItem(`notes:${id}`)));
await appos.newLiveFile();                  // a new file of this app, in its own tab
await appos.openLiveFile(otherId);          // another of its files, in its tab
```

- The app's first file is `primary`. It owns what the origin stored before files existed, so apps keep their data.
- A cloud file is a LiveWorker someone shared: open it with `appos.liveWorkers.open(file.actor)`. See [LiveWorkers](08-live-workers.md).
- **Browser storage is a cache.** localStorage and IndexedDB in an app's frame can go at any time: Safari clears them every time it quits, and every browser keeps them apart for each site the app is embedded in. Keep anything that must last in a file on a host: a LiveWorker (`appos.newLiveFile()`, `appos.liveWorkers.open(file.actor)`, [LiveWorkers](08-live-workers.md)) or a file shared by link (`appos.shareFile`, below). Rebuild the cache from there.
- **appOS moves a file on this device to a host.** In an app with LiveWorkers, a file made while signed out lives on this device. The next time it opens with a host that takes it, appOS makes a LiveWorker of the app's first class on the host where the person's new files go, as New would have, and the file is that LiveWorker from then on, under the same `liveFile().id`. The app never asks for the move or picks the host: it opens `file.actor` when there is one. An app that kept something for the file in its frame moves it into the LiveWorker when it finds both, then deletes it there. `actor` is missing while no host can take the file (signed out, offline): it stays on this device. appOS moves only the files of an app whose manifest says it does that, `"appos": { "movesIn": true }`; any other app's file on this device stays there. An app sets it once its build moves in what it kept, or has nothing kept to move. (Our own apps' builds from before the flag that move their data in are listed in the shell, workers/dashboard/src/lib/moves-in.ts.)
- Deleting an app's last local file erases its origin's storage. Deleting one of several tells the app at its next launch (`onLiveFileRemoved`), since only it knows where that file's data is.
- An app that lists its own files uses `appos.files.list()` and opens one with `appos.files.open(address)` ([List and Recent](#list-and-recent)). `appos.openLiveFile(id)` opens one by the id `liveFile()` gave it, as App info does. An id that isn't one of the app's files gets `no-file`.

## Files shared by link

An app whose file is one text value in its own format (Markdown, JSON) can share it by link, with no LiveWorker. Markdown's Copy link does.

```js
const { url, created } = await appos.shareFile(text); // this file, moved to the appOS cloud: its link
const file = await appos.liveText();                  // undefined while the file isn't shared by link
const first = await file.loaded();
file.onChange((text) => show(text));                  // someone else's write
file.save(next);                                      // replaces the text for everyone
file.onStatus((s) => showStatus(s.state));            // "connecting", "live" (with peers), "offline", "error"
```

- `appos.shareFile(data)` moves the file this frame runs, a file on this device, to the appOS cloud as a live file holding `data` (text, at most 512 KB), and answers its link: `https://…/f/<id>#k=<key>`. Already shared, it answers the same link with `created: false`. A LiveWorker's file is refused (`bad-request`): share it with `appos.share`.
- Anyone with the link opens the file and edits it, with no sign-in. There is no owner, no roles and no read-only link. The key stays in the link's `#` part, so no server sees it. To stop sharing, delete the file.
- `appos.liveText()` connects to it and answers a `LiveText`: `loaded()`, `data`, `save(text)`, `saving`, `onChange(fn)`, `onStatus(fn)`, `url` and `close()`. appOS holds the connection and the key. Undefined when the file isn't shared by link.
- A save replaces the text for everyone, and the last one wins: nothing is merged. A save the cloud hasn't confirmed is sent again after a reconnect.
- 50 people can have one file open. A file nobody opened for 90 days is deleted.

A **file link** carries a small file in the link itself: `/a/<app DID>/<name>#d=<data>`, the data base64url, up to 256 KB of it. Lightbox takes a scene source's URL from one.

- Opening one makes this device's file for `<name>`, or reopens it. `appos.launchData()` answers the link's `<data>` as it is, base64url, the first time it is called: the app decodes it into its own format. After that, or when no file link opened the app, it is undefined. `launchData()` is deprecated, and file links go in the next release: nothing makes them now. Share a live file instead.
- Reopening the link reopens the same file, so fill the file only when it is new.
- The data came from a link: treat it as untrusted input.

## One app's page in another

An app can show a page of another app inside its own: the Board's composer in Blueprints, say. The other app owns the page; the app that shows it only gives it a place and tells it what is selected.

```js
// In the app that shows it: a box for it, and what is selected here.
const composer = appos.embed(slot, "did:web:appos.assistant-ui.workers.dev:apps:board", "/composer");
appos.setSelection({ address, lines: [12, 14], text });   // or null
composer.remove();

// In the page that is shown: what is selected in the app that shows it, now and as it changes.
appos.onSelection((s) => s && quote(s.text, s.address, s.lines, s.app.name));
```

- The app lists the pages it offers in its manifest: `"appos": { "embeddable": ["/composer"] }`. No other page of it shows.
- The shell runs the page as a frame of its own app, with its own storage, files and grants (the person's last-opened file of it on this device, never a new one), over the slot. The app that shows it never holds that frame: it can't read it, navigate it or cover it.
- The slot keeps its width; its height becomes the page's (its body's). A shown page keeps its body as tall as what it shows.
- A selection is the words (at most 20,000 characters), the address of what they are in, and their first and last line there. The shell adds the app it came from, and gives it only to the pages that app shows.
- One level: a shown page shows no other app's. Shown pages go with the document that showed them.

### A file in another app

An app can show a file inside its own, in the app that opens it: a team's calendar in a plan, live. It names the file by its address (its link: `appos.files.list()` and the Files app give it); appOS does the rest.

```js
const week = appos.embedFile(slot, "https://appos.assistant-ui.workers.dev/simon/team.cal");
week.remove();
```

- The file's app says its files may be shown inside other apps, in its manifest: `"appos": { "embeddableFiles": true }`. A file of an app that doesn't shows "Can't open this file" ("This app doesn't allow its files to be shown in other apps"). An app opts in when its files make sense to see from elsewhere and look right read-only.
- appOS, not the app that shows it, finds the file at the address and the app it opens in, and checks the person here may open it. Then it runs that app's frame on the file over the slot, as `embed` runs a page, with its own storage and grants. It stays live as the file changes.
- A shown file is read-only: its frame runs as a viewer, whatever the person's role, the owner's too. Its calls are capped at viewer (the app's backend sees `viewer` in its caller's roles, a LiveWorker's `roles` say `viewer`), and it can't rename, share or delete the file, or make a new one. So nothing clicked in the slot changes the file, wherever the app that shows it lays the slot. The person opens the file itself to change it.
- The app that shows it gets only `{ remove() }`: not the file's data, its app or a token. The file doesn't go to the person's Recent; it was shown, not opened.
- A file the person can't open (nothing at the address, not shared with them, signed out, its app not to be had or not opted in) shows "Can't open this file" and why, in the slot. Nothing is thrown in the app that shows it.
- The slot keeps the size the app gives it: unlike a shown page's, the file's height doesn't come back, since it would say whether the file opened. `appos.setSelection` reaches the file's frame as it reaches a shown page.
- An address is a file in the appOS cloud. A file kept only on another host, or on this device, has none yet.
