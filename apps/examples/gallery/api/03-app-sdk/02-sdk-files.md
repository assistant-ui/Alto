# Files and LiveWorkers

Import `{ alto }` from `@alto-os/sdk` and start with `await alto.liveFile()`. A file open in the shell, a listing in a picker and the backend that stores the data use different IDs. Mixing them up can open the wrong copy.

| You have | Pass it to |
| --- | --- |
| `LiveFile.id` | `alto.openLiveFile(id)` to open that shell file in a tab |
| `LiveFile.actor` or `AppFile.actor` | `alto.liveWorkers.open(id)` to reach a hosted file |
| `AppFile.address` | `alto.files.open(address)` and your app’s own file menu actions |
| `IndexedFile.key` | Library’s system APIs only |

## Current file

`const file = await alto.liveFile()` gives you a `LiveFile` or `undefined`, for example on an app’s start page. **`file.id` identifies the file in this shell. `file.actor` identifies its worker on a host.** A device file can have an ID before it has a worker.

Check `file.kind` (`"local"` or `"cloud"`), `file.primary` and the optional `file.title`. The primary file is the original file for an app that predates separate files.

- With `actor`, open that LiveWorker. With `actors`, open the workers in the workspace separately. They can be on different hosts.
- With neither, check for a [guest text file](#live-text-links) or local data. Avoid creating a replacement record just because a host is down.
- `await alto.newLiveFile()` makes a file in its own tab. It returns `{ id, kind }` or `null`. Use `alto.files.create()` to get the new worker ID in a page that runs a file already. In a tab without a file, [the new one takes its place](#picker-and-lists).

### Device files after sign-in

In a bundled app with [`movesIn`](#/move-a-file), a local file can acquire an `actor` while keeping its `id` in the original profile. Your code moves the data and checks for a newer local or hosted copy. Website embeds don’t make this transition.

### File cleanup

If someone loses access to a **hosted file**, [listen for `alto.onAccess`](#sharing-and-access). The owner may still have the file.

For **local files** deleted since the app last ran, register `alto.onLiveFileRemoved(fn)` once, before your first SDK call. The callback receives an array of local file IDs at launch. Resolve after deleting their cached data. If cleanup fails or the page closes early, Alto can deliver the same IDs again.

## Picker and lists

Declare `"files"` in [`alto.apis`](#/manifest/declare-apis). These calls on `alto.files` are asynchronous. Cancellation in a picker returns `null`.

| Method | Result |
| --- | --- |
| `alto.files.open({ kind, multiple })` | The person chooses or makes a file. Returns `{ ids, workspace? }`. Both options are optional. Use a declared worker class as `kind`. Multiple selection needs `alto.multiple`. |
| `alto.files.open(address)` | Opens a file of your app in its own tab. Handle `no-file` or `unreachable` by offering to refresh the list. |
| `alto.files.create({ kind })` | Shows **New**. Returns `{ id }` with the chosen file’s worker ID. Omit the argument to let the shell decide the class. |
| `alto.files.list({ folder })` | `AppFile[]` sorted by name. Use a path like `"Work/Plans"` or `""` for the top. Omit the argument for all folders. |
| `alto.files.recent({ limit })` | `AppFile[]` opened on this device, newest first. Default 10, maximum 50. |

**In a tab without a file, the one picked, made or opened takes the tab’s place.** Your page starts again on it, with `alto.liveFile()` giving the file, and the old page closes soon after. Don’t go on working there after the call returns. Do what the file needs, such as writing imported content, from the page that starts.

An `AppFile` gives you `name`, `folder`, `host`, `shared`, `address` and optional `actor`, `updatedAt` and `openedAt`. Times are in milliseconds. An address can change when the file moves. Some addresses only work in the picker. Refresh after a rename or move. If Alto can’t reach its cloud, listing may fail with `unreachable`. A disconnected third-party host can be missing from the result.

### Rename, move, delete and share

Use an address from the latest list. To avoid acting on a stale name, pass `{ from: file.name }` as the last argument to rename, move or delete. On `changed`, fetch the list again and let the person review it.

| Method | Behavior |
| --- | --- |
| `alto.files.rename(address, name, options?)` | Returns the resulting name. `name-taken` means a file already has it in that folder. |
| `alto.files.move(address, folder, options?)` | Moves within the same host. Use `""` for the top. |
| `alto.files.delete(address, options?)` | Alto asks first. Resolves to `"trash"`, `"delete"` (permanent) or `"remove"` (hide someone else’s file here). A refusal rejects with `cancelled`. |
| `alto.files.share(address)` | Shows the Share sheet for that file. |

**Reserved for Library.** `all()` returns a system-wide `FileIndex` with `IndexedFile` and `IndexedFolder` entries. `openInApp`, `closeOpenWeb`, `newFile`, `fork`, `trash` (each `TrashedFile` includes the deletion and purge times), `restore`, `emptyTrash`, `addToHome` and the `folders` methods are system operations. Declaring `"files"` in another app doesn’t enable them.

### Links to other apps

`alto.files.links()` asks to list files, apps and conversations outside your app. It needs SDK 0.0.10 or later. Each `Linkable` has a `name`, `url`, `kind` (`file`, `app` or `chat`) and an `app` with its ID and name. The list omits the contents. Use `{ ask: false }` to check for access without prompting. Handle `not-asked` and `denied` separately.

## Hosted files

A `LiveWorker` represents one backend instance. The data belongs to that instance. Your app can have many files of the same class. You can [build a shared counter](#/live-files) or [move a device file to a host](#/move-a-file).

| Call | Result |
| --- | --- |
| `alto.liveWorkers.open(id)` | A connected `LiveWorker` with `id`, `path` and `roles`. Can reject with `not-member`. |
| `alto.liveWorkers.create(className, { title })` | A new worker on the person’s default host. The optional second argument is experimental. Alto cleans the suggested file name and numbers duplicates. The app can still change it with `alto.setTitle` until the person renames it. Older shells and hosts may ignore it. Returns a `LiveWorkerEntry` plus `url` and `host`. |
| `alto.liveWorkers.list()` | `LiveWorkerEntry[]` across hosts. Each has `id`, `name`, `role` and sometimes `url`. |
| `alto.liveWorkers.launched()` | The worker a share link opened, or `undefined`. |
| `alto.liveWorkers.revoke(id, user)` | Owner only. Removes that user’s role or pending invite. Use the Share sheet to add someone. |

### Worker methods

These calls run in your page. For the class on the file’s host, see the [LiveWorker runtime](07-liveworker-runtime.md).

- `await worker.fetch(path, init?)` returns a `Response`. Check `ok` and handle an error body. A failed network request may have reached the server.
- `await worker.call(method, ...args)` invokes a [public method](07-liveworker-runtime.md#who-can-call-a-method). Check the caller inside the worker even if the page hides controls for viewers.
- `await worker.info()` refreshes `roles` and returns `LiveWorkerInfo` with the class, owner, access and optional running build, pending update, storage, address and host features.
  The owner sees members’ roles in `grants`. **An empty `grants` object doesn’t mean the file is private.** A link may let more people join. Check **Link access** in [Share](#sharing-and-access) and check `openWeb` separately.
- `await worker.profiles()` lists members. Each `LiveWorkerProfile` has a user ID, role and optional name and image.
- `await worker.oauth(client)` reads the file’s own sign-in state with a service. See [OAuth for one file](04-sdk-integrations.md#oauth-for-one-file).

### Sharing and access

`alto.onAccess(fn)` reports a role change when Alto sees it in a response. **A WebSocket alone won’t report the new role.** After a disconnect, make a fetch or RPC call to check access. An event stream can report a change when it reconnects. Check permissions in the worker on every write.

If two files are open, match `actor` to `worker.id` so losing access to one leaves the other alone.

```js
function watchAccess(worker, forget) {
  return alto.onAccess(({ actor, role }) => {
    if (actor === worker.id && role === null) {
      forget(actor);
    }
  });
}
```

Run `const stop = watchAccess(worker, forget)` for each open worker. Your `forget` function should hide that file, clear its cache and stop retries. Call `stop()` when you leave.

Each `AccessChange` carries a `LiveWorkerRole` (`"owner"`, `"editor"` or `"viewer"`) or `null` if you lost access. If an editor becomes a viewer, keep the file visible and disable editing. Treat `worker.roles` as a snapshot. Call `await worker.info()` to refresh it.

Use `await alto.share()` for the open worker, or `await alto.share(worker.id)` for a specific one. Call directly from a click or key press. Waiting for a network lookup first can cause `needs-user-gesture`. The promise means the sheet opened. It doesn’t tell you who was invited.

The owner can duplicate a file in Library. [See which data and settings carry over](07-liveworker-runtime.md#copies-and-exports).

### Storage and public access

`await alto.requestStorage(bytes)` asks for the **total** space a file needs. Declare `alto.storage`. Check `{ allowed, bytes }` for the outcome and actual room. A host can reject with `host-limit`.

`await alto.requestOpenWeb()` asks the owner whether to open an eligible file to Git, webhooks and signed URLs. Declare `alto.openWeb`. The result is `{ open, url? }`, where `url` is the file’s Git address. Review the [public handler](#/backends/public-requests) before offering this. On Alto Cloud, no other anonymous request reaches your worker. Closing it to the web also invalidates [webhook and signed download URLs](07-liveworker-runtime.md#webhooks-and-signed-downloads).

## Live text links

**For older apps.** Anyone with a live text link can edit without signing in. No one can turn off the link. Use [`alto.share()` with a hosted file](#sharing-and-access) for new invitations.

`await alto.shareFile()` returns the existing link of a file that was shared this way, as `{ url, created: false }`. Alto no longer makes new links of this kind. For any other file the call rejects with code `no-new-links`. One exception: a file still in the browser of a signed-in person, in an app with `movesIn`, moves to their files first. Alto then opens its own Share sheet and the call rejects with code `moved`.

`await alto.liveText()` returns a `LiveText` connection or `undefined`. Call `await loaded()` for the initial string. `data` holds the last value and `at` the last known host timestamp in milliseconds. `save(text)` replaces the whole value. `saving` stays true during an unconfirmed write. The latest write wins.

`onChange(fn)` receives other people’s replacements. `onStatus(fn)` reports `LiveTextStatus`, one of `connecting`, `live` (with `peers`), `offline` or `error`. Both return unsubscribe functions. Call `close()` when finished. Protect a pending edit before closing.

## Lower-level backend access

`backend` and `alto.backend` expose the same handle. `fetch(path, init?)` takes an app backend path such as `/whoami` and returns a streamed response. `connect(path, protocols?)` opens a WebSocket on supported hosts. `token()` obtains a short-lived app credential when available. Keep it out of logs and URLs. Prefer `worker.fetch` and the [Statewire adapter](06-statewire-api.md) for file data.
