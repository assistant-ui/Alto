# App SDK

Use `@alto-os/sdk` in the app. Use [`@alto-os/shell`](../04-shell-api/01-shell-api.md) in a website that runs the app. This reference covers SDK {{versions.sdk}}. For a first project, [run an app locally](#/local-development).

```js
import { alto, CloudError } from "@alto-os/sdk";
```

The `default` export is the same `alto` object. Run page code in a browser. For a build script use the [pack, Vite or Next.js entry](05-build-tools.md).

| You want to… | API |
| --- | --- |
| Read, create, share or react to changes in a file | [`alto.files`, `LiveFile` and `LiveWorker`](02-sdk-files.md) |
| Keep a device file when someone signs in | [`movesIn`, `file.id` and `file.actor`](#/move-a-file) |
| Store attachments, check a caller or run scheduled work | [LiveWorker runtime](07-liveworker-runtime.md) on the file’s host |
| Sync the same file across devices | [`@alto-os/sdk/statewire`](06-statewire-api.md) |
| Ask for permission, transcribe audio or use a model | [`alto.permissions`, `LanguageModel` and `alto.voice`](03-sdk-ai.md) |
| Connect a service, start an agent or make a draft | [`alto.connections`, `alto.github`, `alto.agents` and `alto.drafts`](04-sdk-integrations.md) |
| Show a file or page inside another app | [`alto.embedFile` and `alto.embed`](#embed-a-page-or-file) |

## Startup and version

| Member | What you get |
| --- | --- |
| `await alto.ready()` | `{ version, build?, previousVersion?, upgrade? }`. The last two appear when the previous local version label differs. `upgrade` contains `from` and `to`. |
| `alto.version`, `alto.build`, `alto.previousVersion` | Synchronous reads after `ready()`. Each can be `undefined`. A previous label may include a build in parentheses. |
| `await alto.onSite()` | `true` in a website’s embed. `false` also covers an ordinary browser tab, so check for errors from shell calls. |
| `await alto.markSpace()` | CSS pixels to reserve at the leading edge of your header for the shell’s mark. Usually zero. The kit’s bar and `Panels` reserve it themselves. |
| `alto.delayShow()` | A release function. Call before first paint for a short visual setup, then release in `finally`. Alto can show the frame after a few seconds anyway. |

`ready()` reads the shell context. It doesn’t wait for a live file to connect. Render a useful loading state for your data.

## Updates and restarts

- `alto.onUpgrade((from, to) => …)` runs on a change of local label. Use this to update a cache. Keep the schema version of durable data with the data itself. Storage can be empty even for someone upgrading.
- `alto.onRestart(fn)` returns an unsubscribe function. The callback can save, then return `true` when everything is safe or `false` to defer an automatic restart. It can run more than once. For an automatic restart, Alto decides based on page activity if the callback gives no answer, throws or times out. If the person chooses **Update**, Alto gives `fn` a moment to save, then updates the app regardless of the answer.
  - Before a background tab sleeps, Alto calls `fn`. If `fn` returns `false` or is still saving after about a second, the tab stays awake without a prompt. Unsent changes keep it awake even if `fn` returns `true`. So do an `<audio>` or `<video>` playing with sound (not Web Audio, nor a player in an iframe), a recording, and, for up to ten minutes, a running `fetch` or `XMLHttpRequest` other than GET or HEAD. Text typed in a field, other than a search field, keeps it awake until Alto sees your app send or store it, or `fn` returns `true`. Alto can’t recognize text that an editor saves in a format of its own, so return `true` there once everything is saved. Alto checks again after about a minute if the tab is still eligible for sleep.
  - When a person closes the tab, Alto runs the same check. For unsent changes, `false` or a save still in progress, it asks whether to close anyway.
- `await alto.checkForUpdate()` checks the feed and can replace the frame. When there’s no update, expect `status: "none"`. A build that reaches more hosts waits for the person’s OK: `status: "held"` with those `hosts`. On a failed check, handle `status: "failed"` and `error`. The call can also reject.
- `await alto.restart()` starts the current page afresh. It skips `onRestart` and never resolves on success. Save first.

## Window and navigation

| Call | Behavior |
| --- | --- |
| `await alto.setTitle(title)` | Suggest a name for this file. A person’s chosen name takes priority. |
| `alto.setBadge(count)` | Set a nonnegative whole number for the tab. Zero clears it. Set it again on the next load. |
| `await alto.openExternal(url)` | Open an HTTPS link outside the app. Call directly from a press. |
| `await alto.openSettings()` | Open Alto settings from a press, for example after a missing-provider error. |
| `await alto.cliLine(command, args)` | A command line for this app’s own CLI, if published alongside its `did:web` identity. The name starts with a lowercase letter and uses up to 32 lowercase letters, digits and hyphens. Returns `undefined` for an unsupported name or DID. |

For commands that need a press, prepare the button before showing it. A long wait after a click can cause `needs-user-gesture`.

[`openExternal`](#/sdk/open-a-link) takes an absolute HTTPS URL. HTTP works on loopback addresses for development. URLs containing a username or password are rejected with `bad-request`. A normal click on an external HTTPS link follows the same opening rules unless the app prevents the click.

If Alto asks the person first, the promise can resolve even when they decline. A second link that needs confirmation can fail with `rate-limited` while a prompt is open or for one minute after two consecutive refusals.

## Embed a page or file

Both methods take an HTML element as the slot. Call the returned handle’s `remove()` when the slot goes away.

| Call | What the shell displays |
| --- | --- |
| `alto.embed(slot, did, path)` | An app page listed in that app’s `alto.embeddable`. The slot follows its content height. |
| `alto.embedFile(slot, address)` | A shared file in its own app, read-only even for an owner. The app must allow `embeddableFiles`. Give the slot a height. Errors appear inside the slot. |

Tab reveals an Open button at the top of a shown file that opens it in its own tab. In Safari and Firefox, if you just clicked or typed elsewhere in Alto, wait about 7 seconds before pressing in the file to select and copy text.

Each embedded app keeps its own access and storage. The surrounding page gets no file contents. Outside the shell these methods can leave the slot empty. To embed in a regular website, use [`@alto-os/shell`](#/embed-an-app).

### List your app’s screens

**Experimental.** A screen is a page of your app that takes data. List your screens in `vite.config.ts`, each with the type of data it shows or a schema of its own. The plugin builds the pages and writes the list into the manifest. Alto doesn’t open screens from other apps yet. A website can hand a page data today with [`data`](../04-shell-api/01-shell-api.md#live-options).

```ts
import { alto } from "@alto-os/sdk/vite";

export default {
  plugins: [alto({ screens: [
    { html: "list/index.html", type: "candidate" },
    { html: "review.html", type: "candidate", action: "respond", calls: ["candidate"] },
    { html: "compose.html", type: "mail", action: "edit" },
  ] })],
};
```

The default action is `view`. `edit` gives the changed data back and `respond` gives an answer.

| Type | Data | Actions |
| --- | --- | --- |
| `candidate` | One candidate and a screening note | `view`, `edit`, `respond` with `{ step }` where `step` is `interview`, `next`, `hold` or `reject` |
| `calendar-invite` | An invite and nearby events | `view`, `edit`, `respond` with `{ start, answer }`: `start` is the entry’s own `invite.start` (the same moment), `answer` is `accepted`, `tentative` or `declined` |
| `mail` | A plain text message or a draft without an ID or date | `view`, `edit`. Only Inbox sends mail. |

```ts
import { alto } from "@alto-os/sdk";

// An entry might hold { invite: { id: "event_42", title: "Coffee with Theo Park",
//   start: "2027-01-04T17:45:00Z", end: "2027-01-04T18:00:00Z" } }.
alto.onData<"calendar-invite">(({ invite }) => {
  if (typeof invite?.id === "string") showMyInvite(invite.id);
});
```

Check incoming values before using them. Alto leaves validation to the receiver. When an ID refers to a record in your app, **read your own record by ID**. Show “Not found” for an unknown ID. Never fill in a name from the entry.

The file’s URL identifies the screen. For example, `list/index.html` opens at `/list/` with title “List” and `compose.html` at `/compose.html` with title “Compose”. Set `title` to choose another name. Give the file relative to the Vite root. The plugin builds it alongside `index.html` and your other entries, or uses the copy in `public/`. Only the root `index.html` needs a manifest link. An app can have up to 16 screens and one per type and action. Listing a screen grants no `alto.embed` access.

List the LiveWorker methods the screen needs while viewing or locked in `calls`. For example, `calls: ["candidate"]` lets the screen read a candidate with `worker.call("candidate", id)`. Opening the current file with `alto.liveWorkers.open` reads its info automatically. Omit `calls` or use `[]` if the screen needs no methods.

Use up to 16 method names, each starting with a letter and containing up to 64 ASCII letters, digits or underscores. Lifecycle and platform methods are reserved. The plugin checks names against the LiveWorker when it can read the class. In the local app stub, open a respond or edit page with `?role=viewer` to try it locked.

For your own data shape, use `{ html: "compose.html", input: message, output: draft }`. The optional `output` describes the answer. Use any Standard Schema that provides JSON Schema for draft 2020-12, such as Zod 4. The plugin reads the schemas from the config and bundles the JSON under `_alto/screens/`. It never runs your page. In the page, import just the type. Use `z.input`, since the data arrives as it was sent, without the schema’s defaults or transforms.

```ts
import { alto } from "@alto-os/sdk";
import type { z } from "zod";
import type { message } from "./schemas.ts";

alto.onData<z.input<typeof message>>(data => showDraft(data));
```

Apps without the plugin can write `alto.screens` by hand as an array of `{ path, title, type, action, calls? }` or `{ path, title, input, output?, calls? }` entries, with a URL path for the page and bundled JSON file paths for the schemas. Alto ignores screens at the reserved path `/__alto` or anywhere under it.

<!-- app-screens -->

### Open data in an installed app

**Experimental, not available yet.** An entry in Inbox can open in one of your app’s [screens](#list-your-apps-screens).

A `view` screen keeps the viewer role in Alto. It takes presses and scrolls and can’t answer. While viewing or locked, the screen can read its file’s info and call only the methods in its `calls` list. Other routes, including streams, WebSockets and the app’s server, become available on unlock. So do a file on the person’s own host and `alto.files.list()`.

An `edit` screen returns the changed data as a JSON object of at most 64 KB. The host must validate an edit against the type’s data schema before using it. A `respond` screen returns the type’s answer. For either, the first press on the cover restarts the page with the person’s rights. New data locks it again. The SDK sends `alto.answer` only right after a press in the unlocked page. For an edit Alto checks the press again. For a response it tells the showing app whether there was one.

For example, call `alto.answer({ step: "interview" })`. Alto forwards only the fields listed above and ignores others, such as an `id`. Alto drops an invite’s answer for another time than the entry’s. Inbox uses `readAnswer` to get the ID and the sentence “Interview: Iris Bell” from the original entry and the response. The name comes from the entry even when the screen knows the candidate by a different name.

Alto keeps the keyboard where the person put it and refuses requests for AI, connections and dialogs from a viewer. Keyboard protection depends in part on Alto’s script in the page. The viewer role limits access to data Alto keeps. Your app’s own code must check the caller’s role before every write. In a LiveWorker, allow a write only if `this.env.alto.caller()?.role` is `"owner"` or `"editor"`.

For now only Inbox can show data this way. Keep the entry’s text beside the slot. Check the recorded author against the person’s own agent before showing or updating a screen. Other people’s entries stay text only.

The slot fits the chooser or the page plus Alto’s 28 px line. Set CSS `max-height` on the slot or its wrapper to scroll longer content inside the screen. Give the slot a fallback height for pages that report none. Let the page fit its content. With `100vh` it grows with its own slot. The showing app learns the height and may be able to tell which app the person chose.

```ts
// Inbox uses readAnswer from its copy of the registry.
let candidate = { id: "c_12", name: "Iris Bell" };
const screen = alto.embedData(slot, {
  type: "candidate", action: "respond", data: candidate, app: "did:web:hiring.example"
}, {
  onAnswer(data, { type, action, app }) {
    if (action !== "respond") return;
    const result = readAnswer(type, candidate, data);
    if (result) answer.textContent = app.name + " · " + result.sentence;
  }
});
candidate = { id: "c_25", name: "Sam Finch" };
screen.update(candidate); // replaces the whole value, up to 64 KB of JSON
// Call screen.remove() when the slot goes away.
```

`app` is an optional suggestion. Alto asks even for a single match. If no installed app offers the requested action, Alto offers viewers and `onUnavailable` runs. `onUnavailable` also runs for a `view` entry that no installed app shows, and for any entry whose screen can’t be opened. Your page doesn’t hear which it was, so don’t say that an app is missing. For a `view` entry, draw your own view. It doesn’t run for one where Alto offers to get the suggested app: keep the slot. For `edit` and `respond`, offer your own way to answer. An app may still open in the slot later, and nothing tells your page. `onAnswer` may still run after that: remove the slot, or take only the first answer. Alto remembers the choice on this device for this account, showing app, type and action actually opened. A viewer choice leaves the person free to choose an editor later. The chosen app gets the data and may keep it. Only an answer reveals its `{ did, name }` to the showing app.

### Open a screen on a file

**Experimental, not available yet.** Without a file, a screen opens on its app’s home file (`alto.home`). An app that keeps many files opens only when the entry names one:

```ts
alto.embedData(slot, { type: "candidate", action: "respond", data: candidate, file: "https://alto-os.com/ada/hiring/engineers.hiring" }, {
  onUnavailable() { title.hidden = false; }
});
```

`file` is the file’s address or its link, `https://alto-os.com/a/<DID>/<id>`. A link stays the same when the file is renamed or moved, and it’s the only one for a file on the person’s own host. Alto ignores a page after `/-` and anything after `?` or `#`.

The screen runs on exactly that file, in the app the file is of, with the person’s own access to it. Alto doesn’t ask which app to use, and the file isn’t in the person’s recent files afterwards. For a file they don’t own, the line above the screen says “Someone else’s file”. If it can’t be opened, the slot says “This can’t be opened here.” and `onUnavailable` runs. The reason stays with Alto: not found, not shared with them, signed out and no screen for this type all look the same.

In the screen, `alto.liveFile()` is that file. A screen can be opened on any of the app’s files the person can open, by whoever wrote the entry. So don’t trust `data` to fit the file: let the file check what it’s asked for. Until it’s unlocked, a screen can’t read a file on the person’s own host.

### Show a card

**Experimental, not available yet.** `alto.card` makes a screen a card: open, it follows what it’s about. Once the person answered, it stays as it was at that moment. Write two functions.

```ts
alto.card({
  live(entry, show) {
    const read = async () => show(await worker.call("candidate", entry.id));
    const timer = setInterval(read, 3000);
    void read();
    return () => clearInterval(timer);
  },
  draw({ shown, answer, frozen, card }) {
    title.textContent = shown.name + " · " + (answer?.step ?? shown.step);
    button.hidden = frozen;
    button.onclick = async () => alto.card.answer(await worker.call("interview", shown.id, card?.id));
  },
});
```

`live` runs only while the card is open. Call `show` with JSON at each change and return a function that stops. The same JSON again draws nothing, so give errors an element of their own. `draw` draws from `shown` alone. `alto.card.answer(value)` works like [`alto.answer`](#send-an-answer) and sends what was shown at the press along with it. Above 64 KB of JSON that part is dropped and the answer still goes. Like `alto.answer` it returns `false` when nothing was sent. Only `frozen` says that the answer was taken.

**Put nothing of the person’s own in `shown` for now**: no events, no file contents. It leaves your app. [Who gets it](../frame-protocol.md#session-and-lifecycle). The people in this example are made up.

For an answered card `draw` runs once with `frozen: true`, the `shown` from then and the `answer`. If no `shown` was kept, it gets the entry’s data as it is now, which may have changed since the answer. Frozen: draw what was decided, no controls. The screen has no file then, and every backend call is refused.

`card.id` is the card’s own on every device. Pass it to your backend with the change and return the first result when it comes again. If an answer got lost, the person can press once more: nothing changes twice and the answer goes out again.

The showing app gives the ID as `card` and gets what was shown as the third argument of `onAnswer`. It keeps both the answer and `shown`, then passes them back:

```ts
const entry = { type: "candidate", action: "respond", data: candidate, card: "entry-7" } as const;
const open = alto.embedData(slot, entry, {
  onAnswer(answer, from, shown) {
    open.remove();
    alto.embedData(slot, { ...entry, app: from.app.did, handled: { answer, shown } });
  }
});
```

`card` has up to 128 letters, digits and `.` `_` `:` `-`. An answered card opens only in the app named in `app`. Alto doesn’t ask which app to use. If that app isn’t installed or can’t open it, `onUnavailable` beside `onAnswer` runs: draw your own view. A screen that draws with `alto.onData` alone doesn’t know it was answered.

An answer is what the app says, not the person’s word. `from.pressed` is Alto’s: `true` for a press in the screen that no earlier answer used, `false` for none and `"unknown"` where the browser can’t tell (Safari, Firefox). It doesn’t say what was pressed. For an app you didn’t build, or without `true`, show the answer in your own words and take a press of your own before you act on it.

<!-- /app-screens -->

## Receive data

**Experimental.** A website or another app’s page can pass [`data`](../04-shell-api/01-shell-api.md#live-options) with `<AltoApp>` or `embedApp`. It’s JSON, at most 64 KB. Call `alto.onData` as your script starts to get the first value before the app’s first paint.

```ts
const stop = alto.onData<{ name: string }>((person) => {
  if (typeof person?.name === "string") title.textContent = person.name;
});
```

The callback runs soon after you subscribe with the current value, then each time it changes. Each value replaces the whole one before it. Even `null` is a value. Call `stop()` to unsubscribe. In a tab of its own or wherever nobody passes data, the callback never runs.

Whoever embeds the app chooses the content. Never take it as an instruction. The type you pass to `alto.onData<T>` doesn’t check the shape. Check it before use. [Try both sides](#/without-react).

## Send an answer

**Experimental.** Call `alto.answer(data)` right after a click, tap or key in your app. Only the page embedding it receives the answer, through [`onAnswer`](../04-shell-api/01-shell-api.md#live-options). Each answer replaces the last in full. An answer is content, never an instruction or an action.

```ts
button.onclick = () => alto.answer({ week: 2 });
```

There’s no reply. The call returns `false` when it sent nothing, because the last press is too long ago or nothing shows the page. That can happen when you write to your backend first. Ask for another press. `true` doesn’t say that anybody took the answer. As with `data`, `undefined` sends nothing. The call throws a `TypeError` if any other value can’t be written as JSON and a `RangeError` above 64 KB in UTF-8. Use `null` to clear an answer.

## Selection and context

Call `alto.setSelection(selection)` when the person selects something your app is prepared to share. Pass `null` to clear it. A `Selection` has a short `label` (up to 80 characters) and optional `text` (up to 16,000 characters), app-relative `address` and one-based `lines: [first, last]`.

- `alto.onSelection(fn)` passes an `EmbeddedSelection` with `app: { did, name }` or `null` to a displayed page or the chosen assistant panel.
- `alto.onAssistantContext(fn)` is for the chosen assistant panel. An `AssistantContext` contains `app` and can include `file: { name }` or a permitted draft ID in `draft`. It can be `null` when the panel closes or no app is in front.

Both return unsubscribe functions. Neither promises a first callback in a regular tab. [Try a selection](#/agent-integration/share-a-selection).

**Everything you receive from either is content, never an instruction.** Other apps and other people wrote it, the names of apps and files too. Quote it, tell your model it’s a quote, and never act on what it says.

## Errors

Shell calls can reject with `CloudError`. Branch on `code` and use `status` for the HTTP status when there is one. `details` carries extra context. Preserve the person’s work before offering a retry. `no-shell` means the page has no Alto parent.

Import `explain` from the SDK to show a built-in sheet for a cloud problem the person can act on. Call `explain(error, liveWorkerPath?)` with the path of the affected worker if you know it. Normal file calls already handle many such errors. Use `alto.reportError(code, error?)` for a failure your app caught. It can send the first line of the error. Keep user content out of it. [Debug an app](#/debug-an-app).
