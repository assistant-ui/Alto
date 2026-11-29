# App files

An appOS app is a signed Web Bundle (`.swbn`): a static web app packed into one file and signed by its DID. See [Signing and identity](02-signing.md).

## Apps and files

There is no install step. An app is code; its data is in files. Home shows your apps: you go through the app you want to use, and the app knows best how to show and group its files (a photos app shows all its photos at once instead of a picker per photo).

- **Decision (Nov 20):** app-centric. Home shows apps, and opening one goes straight into it. This reverses the files-first Home of decision 19, which stays one tap away as **Recent files**. Where data lives is in each app's App info and in the Files app.
- **A file is a LiveWorker** on one of your hosts ([LiveWorkers](08-live-workers.md)), or a file on this device. **Recent files** (on Home) lists them from every host the shell is signed in to, in one list, newest first: the app's icon, the file's name, its host and when you last opened it.
- **Open a file** and its app opens on it, in a tab.
- **Files from other devices**: a host lists every file with its app (`GET /files` on a host, `/api/cloud/actors` in the cloud: `{ did, name?, src }`, `src` the app's `.swbn` or update feed). Home shows them even when the app isn't on this device yet; opening one gets the app from `src` (only if it is that DID), then opens the file. Until then, its menu has only **Remove from Home**.
- **Open an app** (on Home) and it opens on its home file, if it has one. Otherwise it opens the file or workspace you used last (opening or switching to its tab counts), or a new one. No sheet in between: an app with several files shows its own view (`appos.files.list()`), or asks with `appos.files.open()`.
- **App info** (an app's menu) lists the app's files: name, where each is stored (this device, the appOS cloud or a host, shared with you or by link), its size when the host reports it (the appOS cloud does), and when you last opened it. Open one, or New.
- **Open** a share link, or a `.swbn` opened with appOS, and it just runs, in a tab. Its file is on Home from then on.
- **Drag** a `.swbn` onto appOS to get the app. An unsigned `.wbn` works too: it is signed on this device and becomes an app of your own. From a URL: `/?install=<url-of-bundle>` (the URL must allow cross-origin requests).
- **Delete** a file: right-click it, long-press it on a phone, or press Delete on it. One confirm, Cancel first.
  - A file you own on a host is deleted there, for everyone who has access. In the appOS cloud it goes to **Trash** for 30 days (Home → Trash, or Files → the host → Trash: Restore, Delete forever, Empty Trash), then for good. On other hosts it goes now.
  - A file shared with you can't be deleted: **Remove from Home** hides it on this device. Opening it again brings it back.
  - A file on this device goes with its data. A workspace goes alone: its files stay.
  - A home file can be deleted. The app makes a new one the next time it opens.
  - A host that refuses (not the owner, offline) leaves the file, with its error under it. A file on a host the shell isn't signed in to says "Sign in to <host> to delete".
- Remove an app (in Apps) to delete its files on this device and its code. LiveWorkers stay on their hosts.
- **Names and folders** belong to the host, like a filesystem's: a name is unique in its folder by name alone (not its app), and a new file takes "Draw", "Draw (2)", …. Folders only organize; sharing is per file, and there are no shared folders. The appOS cloud keeps both; other hosts and this device list files at the top for now ([Cloud backends](04-cloud.md), docs/backend.md "Files and folders").
- **A file's type is its app** (its DID), as a MIME type is: that decides what opens it. `appos.extension` in the manifest (`"md"`, `"board"`: 1 to 16 lowercase letters or digits) is only shown after the name, dimmed. It is never part of the name.
- **A file's address** is `https://<host>/<owner's handle>/<folders>/<name>`, with the extension or without (`…/simon/notes/plan` and `…/simon/notes/plan.board` are the same file). It opens the file for its owner and the people it is shared with; anyone else finds nothing there, as at an address that names nothing. Rename or move it and its address changes. **Copy link** in Files copies it.

### Home files

```json
{ "name": "Life Board", "appos": { "home": true, "actors": { "Board": { "main": "board.js" } } } }
```

- `appos.home: true`: the app has one home file per user, named after the app.
- Opened from Apps or an install link, the app opens on its home file: the default host's, else the one another host has. If no host has one yet, the shell makes it on the default host (`appos.liveWorkers.create` of the first LiveWorker class, marked as home).
- A home file is an ordinary file. It is on Home like any other, and the app can still make more files.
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
- `appos.placement: "server"` in the manifest says the app's files work best on an always-on server (a git server, an MCP server); with no placement there's no preference. When New is on a device, it says so (agents reach the file only while that device is awake, and services like ChatGPT can't reach it at all) and offers **Create on server**, the default, which makes the file on your first server host instead, and **Create here anyway**. A server is the appOS cloud or a host that says it's always on in its sign-in metadata (`appos_always_on`, docs/host-contract.md). Any other host is a device.
- The Files app's **New file** uses the same dialog at the folder it shows, with the app to pick too; the file opens in that app.
- A file's name is its name on its host (the cloud's Drive), else what its LiveWorker's `title()` method answers, else its title on Home, else the app's name.
- The app gets only what the user picked or made there. `appos.liveWorkers.list()` still lists the app's own files.
- Home files skip the dialog: the shell opens them.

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
- `open(address)` opens the file in its own tab, as Recent files does; the app's frame there gets it from `appos.liveFile()`. The shell opens it only after finding that address among this app's files the person can reach now. Any other address (another app's file, one they can't reach, one that names nothing) rejects with `no-file`, the same answer for each.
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
- **New folder**, and rename, move or delete a folder (an empty one), on a host that keeps folders.
- **Trash** per host (the appOS cloud): Restore, Delete forever, Empty Trash.
- A people icon marks a file someone besides its owner is in.

```js
const { hosts, files, folders } = await appos.files.all(); // the Files app only
await appos.files.openInApp(files[0].key);                 // opens it in its own app, in a tab
await appos.files.rename(key, "Plan");                     // "name-taken" when the folder has one
await appos.files.move(key, folders[0].id);                // "" for the top
await appos.files.delete(key);                             // "trash" | "delete" | "remove"
await appos.files.share(key);                              // the shell's Share sheet
const trash = await appos.files.trash();                   // then restore(key), purge(key) or emptyTrash()
await appos.files.folders.create("cloud", "Work");         // rename, move, delete
```

- `appos.files.all()` is read-only: each file's key, title, app (DID, name, icon, extension), host, folder, address, where it is stored, size, when it was opened, the user's role, and whether it is shared; each host's folders. Never its data, link keys or tokens. The Files app's own files are left out.
- `appos.files.openInApp(key)` asks the shell to open the file in its app, as Recent files does. It gives the caller nothing. The other calls change only where a file is and what it's called, through its host, which enforces who may.
- Only the Files app's DID gets any of these; every other app gets `forbidden`. There is no prompt and no grant in Settings: the shell gives it by DID, and the DID is a did:web on appOS's own domain, so only appOS's key signs a bundle that passes as it. Dev builds also let one DID set in `localStorage["appos:dev-files-did"]` pass, for tests.
- Why an app, not a built-in: it shows the capability model can carry a system view (a signed DID, a scoped read-only API), and it ships and updates through the store like any app.

## Apps from a URL

An app doesn't have to be a bundle. "Open by URL…" in appOS's menu takes the address of a web app whose page links a web app manifest (`<link rel="manifest">` with a `name`). It runs in the same sandbox as any app:

- Its origin is `<label>.apps.auiusercontent.com`, where the label is the hash of its URL (origin and folder path, like `https://example.com/app/`). Its identity is that URL, shown as "Hosted by example.com".
- There is no signature. appOS serves whatever that server serves now. There are no updates to install and nothing to download.
- Its files are on Home like any other.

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
import { appos } from "appos-client";

const file = await appos.liveFile();        // { id, kind: "local" | "cloud", primary, actor?, title? }
const key = file?.primary ? "notes" : `notes:${file.id}`;
appos.onLiveFileRemoved((ids) => ids.forEach((id) => localStorage.removeItem(`notes:${id}`)));
await appos.newLiveFile();                  // a new file of this app, in its own tab
await appos.openLiveFile(otherId);          // another of its files, in its tab
```

- The app's first file is `primary`. It owns what the origin stored before files existed, so apps keep their data.
- A cloud file is a LiveWorker someone shared: open it with `appos.liveWorkers.open(file.actor)`. See [LiveWorkers](08-live-workers.md).
- Deleting an app's last local file erases its origin's storage. Deleting one of several tells the app at its next launch (`onLiveFileRemoved`), since only it knows where that file's data is.
- An app that lists its own files uses `appos.files.list()` and opens one with `appos.files.open(address)` ([List and Recent](#list-and-recent)). `appos.openLiveFile(id)` opens one by the id `liveFile()` gave it, as App info does. An id that isn't one of the app's files gets `no-file`.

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
