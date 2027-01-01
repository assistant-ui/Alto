# Use the app SDK

Import `@alto-os/sdk` in the page that runs **inside** Alto. It connects the page to the shell, the current file and services the person can choose to use. A site that displays an app uses [`@alto-os/shell`](../03-embed-an-app.md) on the outside.

Looking up a method? Open the [App SDK reference](#/app-sdk) or go straight to [files](#/sdk-files), [Statewire](#/statewire-api), [AI](#/sdk-ai) or [integrations](#/sdk-integrations).

```sh
npm install @alto-os/sdk
```

## Start the page

Let the main screen render even if the shell, a file or a service isn’t available yet. A page opened directly in a browser tab has no Alto parent. A site embedding your bundle can offer a smaller set of services than Alto itself.

```js
import { alto } from "@alto-os/sdk";

async function describeLaunch() {
  if (window.parent === window) return "Standalone preview";
  if (await alto.onSite()) return "Embedded on a website";

  const { version, build } = await alto.ready();
  const file = await alto.liveFile();
  const label = build === undefined ? version : version + " (" + build + ")";
  return (file?.title || "No file title") + " · " + label;
}

describeLaunch().then(console.log).catch(console.error);
```

`ready()` resolves to version information. It doesn’t wait for a backend, sign the person in or grant a permission. `onSite()` identifies a website using `@alto-os/shell`. Both a plain tab and an Alto window can return `false`.

For a short startup transition, call `const show = alto.delayShow()` before the first paint. Call `show()` in a `finally` block as soon as the page can show useful content or an error. Alto only holds the frame for a few seconds.

## Choose how to open a file

Use `await alto.liveFile()` first. Four answers are common.

| Result | Next step |
| --- | --- |
| `undefined` | Draw your start page or offer a file picker. A development preview can run without a file. |
| A file with `actor` | `await alto.liveWorkers.open(file.actor)` connects to the backend for this file. |
| A file with `actors` | It’s a workspace. Handle the results for each file separately. One host may be unavailable. |
| A file without a worker | Check whether it’s device-only or a [guest link](#guest-links). Don’t replace it with an empty cloud file. |

If someone signs in with an existing device file, `movesIn` lets Alto give it a worker. Use the same `file.id` to find the local data, even after `file.actor` appears. [Move a note without losing an edit](11-move-a-file.md).

**Three identifiers have different jobs.** Use `file.id` for state associated with this file in the shell, `file.actor` for its LiveWorker and `address` from `alto.files.list()` to open a listed item. A rename can change an address. Some addresses work only in the picker.

### Add an Open button

Declare `"files"` in [`alto.apis`](01-manifest.md#declare-apis). To build a list of recent files, put `<ul id="recent"></ul>` on your page.

```js
import { alto } from "@alto-os/sdk";

async function recent() {
  const list = document.querySelector("#recent");
  const files = await alto.files.recent({ limit: 5 });
  for (const file of files) {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.textContent = file.name + " · " + file.host;
    button.onclick = async () => {
      try {
        await alto.files.open(file.address);
      } catch {
        button.textContent = "Can’t open this file. Refresh the list.";
      }
    };
    row.append(button);
    list.append(row);
  }
}

recent().catch(() => {
  document.querySelector("#recent").replaceWith("Recent files unavailable.");
});
```

| Call | Result |
| --- | --- |
| `alto.files.list({ folder: "Work" })` | This app’s files in that folder. Omit the options to list them across folders. |
| `alto.files.recent({ limit: 5 })` | Files of this app opened recently on this device. Default 10, maximum 50. |
| `alto.files.open()` | A picker for this app’s hosted files. Use `ids` for the chosen workers. Cancellation returns `null`. |
| `alto.files.create({ kind: "Counter" })` | A New dialog. On success, `id` names a new LiveWorker of that class. Cancellation returns `null`. |
| `alto.newLiveFile()` | Makes a file and opens it in its own tab. Returns the shell file’s ID and kind, or `null`. |
| `alto.openLiveFile(id)` | Opens a file by its shell ID. |

An app can ask the person for permission to list [links to other apps, files and chats](#/sdk-files/links-to-other-apps). Check which SDK versions include this feature.

## Work with a hosted file

[Build a shared counter](03-live-files.md) for a complete example. Once you have a `worker` from `alto.liveWorkers.open(id)`, use `worker.fetch(path, options)` for requests to its `fetch` handler. Check `response.ok`. You can also call a method with `worker.call("methodName", ...args)`. Keep internal helpers private and validate the caller and arguments in each operation.

- `worker.roles` is the person’s access when you opened the worker. `await worker.info()` refreshes it. Enforce access in the backend on every call.
- [`alto.onAccess`](#/sdk-files/sharing-and-access) reports changes to a hosted file. If `role` becomes `null`, stop showing that file and clear its cached data. Match `actor` to `worker.id` if several files are open.
- From a click or key press, `await alto.share()` opens the current file’s **Share** sheet. Use `alto.share(worker.id)` for another of your app’s files. The promise resolves when the sheet opens. It tells you nothing about whom the person invited.

## Guest links

For new invitations, use a hosted file and `alto.share()` to [choose who can edit](../02-apps-and-files/03-sharing.md#invite-someone).

[Older links from Canvas and Markdown](../02-apps-and-files/03-sharing.md#older-links-made-without-an-account) still work. These text files have no owner. **Anyone with the link can edit, and nobody can turn the link off.** If you maintain an app that used `alto.shareFile(text)`, [read existing links with `alto.liveText()`](#/sdk-files/live-text-links). The last replacement wins.

## Keep edits safe

Save while the person works. Don’t wait for a close event. Frame storage such as IndexedDB is disposable. Other tabs may hold older builds. A file’s durable schema needs its own migration logic on the host.

- `alto.onRestart(fn)` lets you finish saving before an automatic restart. Return `true` only if everything is saved, including open dialogs. Return `false` to ask Alto to try again. If the person chooses **Update**, Alto gives `fn` a moment to save, then updates the app regardless of the answer.
  - Alto asks `fn` before a background tab sleeps too. [What else keeps a tab awake](#/app-sdk/updates-and-restarts).
  - When a person closes the tab, Alto runs the same check. For unsent changes, `false` or a save still in progress, it asks whether to close anyway.
- `alto.restart()` starts a new frame. Save **before** calling it. It skips the listener and doesn’t resolve on success.
- `alto.onUpgrade(fn)` reports a change from the previous local version label. Cache loss can look like a first visit. `alto.checkForUpdate()` asks Alto to check the feed.
- For deleted **local files**, register [`alto.onLiveFileRemoved(fn)`](#/sdk-files/file-cleanup) before your first Alto call. Delete the entries for the IDs it supplies. Cleanup can run more than once. For lost access to a hosted file, use [`alto.onAccess`](#/sdk-files/sharing-and-access).

## Fit into the shell

| Call | Use |
| --- | --- |
| `alto.setTitle("Field notes")` | Suggest a file name. A name chosen by the person takes priority. |
| `alto.setBadge(3)` | Set a count for the open tab. Pass 0 to clear. |
| `alto.openExternal(url)` | [Open an external page](#open-a-link) from a press. |
| `alto.setSelection(selection)` | Offer [current context](08-agent-integration.md#share-a-selection) to the assistant and embedded pages. Pass `null` to clear. |
| `alto.reportError("notes-load-failed")` | Report a caught failure using a stable code. Keep user text, addresses and keys out of the code and message. |

For permission-aware examples, see [AI and voice](05-ai-and-permissions.md) and [connected services](09-connections.md).

## Open a link

Use an ordinary [link](#/app-sdk/window-and-navigation) to open a page, also when its address comes from data. In Alto on the web, a click on `<a href="https://example.org/tickets">Tickets</a>` opens the site in a new tab, and so does a form the person sends to another site, or a press whose script sets `location.href` to one. The app stays where it was. A link to one of your app’s own pages that opens in a new tab, such as one with `target="_blank"`, opens the same file on that page.

For a link to another program, such as `mailto:`, `vscode:`, `slack:` or `webcal:`, Alto asks the browser to open the address in a new tab. The browser decides whether to pass it to an installed program. Setting `location.href` on a press does the same in browsers with `window.navigation` except Firefox. In Firefox the script opens nothing, so use a link.

Apart from web links, Alto for Mac asks the system to open only `mailto:` and `tel:` links. The iPhone app and the local Mac preview allow only `mailto:`, `tel:`, `sms:`, `facetime:` and `maps:`. All three ignore `vscode:`, `slack:` and `webcal:`.

Where a script opens the page and there is no link to press, call `alto.openExternal(url)` from the press, with the HTTPS address ready before it. Given a button with `id="tickets"` and an empty `<p role="status"></p>`, try this.

```js
import { alto } from "@alto-os/sdk";

const message = document.querySelector('[role="status"]');
document.querySelector("#tickets").onclick = async () => {
  message.textContent = "";
  try {
    await alto.openExternal("https://example.org/tickets");
  } catch (error) {
    message.textContent = error.code === "rate-limited"
      ? "Please wait before opening another link."
      : "Couldn’t open the ticket page.";
  }
};
```

Alto may ask **Open this link?** The call can resolve even when the person chooses **Not now**. Wait for the person to try again. Don’t retry automatically or open a second tab yourself.
