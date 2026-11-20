# App files

An appOS app is a signed Web Bundle (`.swbn`): a static web app packed into one file and signed by its DID. See [Signing and identity](02-signing.md).

## Apps and files

There is no install step. An app is code. What you open are files. Home shows your files, not apps.

- **A file is an actor** on one of your hosts ([Web actors](08-web-actors.md)), or a file on this device. Home lists them from every host the shell is signed in to, in one list, newest first: the app's icon, the file's name, its host and when you last opened it.
- **Open a file** and its app opens on it, in a tab.
- **Files from other devices**: a host lists every file with its app (`GET /files` on a host, `/api/cloud/actors` in the cloud: `{ did, name?, src }`, `src` the app's `.swbn` or update feed). Home shows them even when the app isn't on this device yet; opening one gets the app from `src` (only if it is that DID), then opens the file. Until then, its menu has only **Remove from Home**.
- **Apps** (on Home) lists the apps you have. Open one and it opens on its home file, if it has one. Otherwise it opens its only file, or lists its files with **New**.
- **Open** a share link, or a `.swbn` opened with appOS, and it just runs, in a tab. Its file is on Home from then on.
- **Drag** a `.swbn` onto appOS to get the app. An unsigned `.wbn` works too: it is signed on this device and becomes an app of your own. From a URL: `/?install=<url-of-bundle>` (the URL must allow cross-origin requests).
- **Delete** a file: right-click it, long-press it on a phone, or press Delete on it. One confirm, Cancel first.
  - A file you own on a host is deleted there, for everyone who has access. In the appOS cloud it goes to **Trash** for 30 days (Home → Trash: Restore, or Delete now), then for good. On other hosts it goes now.
  - A file shared with you can't be deleted: **Remove from Home** hides it on this device. Opening it again brings it back.
  - A file on this device goes with its data. A workspace goes alone: its files stay.
  - A home file can be deleted. The app makes a new one the next time it opens.
  - A host that refuses (not the owner, offline) leaves the file, with its error under it. A file on a host the shell isn't signed in to says "Sign in to <host> to delete".
- Remove an app (in Apps) to delete its files on this device and its code. Actors stay on their hosts.
- Later: folders.

### Home files

```json
{ "name": "Life Board", "appos": { "home": true, "actors": { "Board": { "main": "board.js" } } } }
```

- `appos.home: true`: the app has one home file per user, named after the app.
- Opened from Apps or an install link, the app opens on its home file: the default host's, else the one another host has. If no host has one yet, the shell makes it on the default host (`appos.actors.create` of the first actor class, marked as home).
- A home file is an ordinary file. It is on Home like any other, and the app can still make more files.
- Without the flag, an app opens to its files and New, as above.
- Later: an app that opts in shows its home file from every host in one view.

### Open and New

```js
const picked = await appos.files.open(); // { ids: [id] } or null
const many = await appos.files.open({ multiple: true }); // { ids, workspace } with appos.multiple
```

- `appos.files.open()` shows the shell's one Open sheet: this app's files on every host, each with its host, and New on a host (the default one picked).
- The app gets only what the user picked or made there. `appos.actors.list()` still lists the app's own files.
- Home files skip the sheet: the shell opens them.

### Workspaces

- `appos.multiple: true` in the manifest: the app opens several files at once. Its picker picks several.
- Picking several saves a workspace: a small file on this device that names the actors, on any hosts. No app code.
- Home shows the workspace instead of its files. Opening it opens the app with them all: `appos.grain().actors`. The app merges them.
- Single-file apps are unchanged.
- Later: workspaces on a host, so they reach your other devices.

Opening the same DID again updates the app and keeps its data. A share link `/a/<did>` with no actor finds the app in the appOS cloud or through its DID document's update feed (an `AppOSUpdates` service).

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

const file = await appos.grain();        // { id, kind: "local" | "cloud", primary, actor?, title? }
const key = file?.primary ? "notes" : `notes:${file.id}`;
appos.onGrainRemoved((ids) => ids.forEach((id) => localStorage.removeItem(`notes:${id}`)));
await appos.newGrain();                  // a new file of this app, in its own tab
```

- The app's first file is `primary`. It owns what the origin stored before files existed, so apps keep their data.
- A cloud file is an actor someone shared: open it with `appos.actors.open(file.actor)`. See [Web actors](08-web-actors.md).
- Deleting an app's last local file erases its origin's storage. Deleting one of several tells the app at its next launch (`onGrainRemoved`), since only it knows where that file's data is.
