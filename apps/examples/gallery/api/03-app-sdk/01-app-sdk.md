# App SDK

Use `@alto-os/sdk` in the app. Use [`@alto-os/shell`](../04-shell-api/01-shell-api.md) in a website that runs the app. This reference covers SDK {{versions.sdk}} unless marked unreleased. For a first project, [run an app locally](#/local-development).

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
- `alto.onRestart(fn)` returns an unsubscribe function. The callback can save, then return `true` when everything is safe or `false` to defer an automatic restart. It can run more than once. With no answer, an error or a timeout, Alto decides based on page activity. A person can still choose **Update**. Alto also calls it before a person closes the tab: on `false`, or when the callback is still saving after a moment, it asks them whether to close anyway. Whatever the app answers, Alto also asks when it finds something the page hasn’t sent.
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

## Receive data

**Experimental.** A website or another app’s page can pass [`data`](../04-shell-api/01-shell-api.md#live-options) with `<AltoApp>` or `embedApp`. It’s JSON, at most 64 KB. Call `alto.onData` as your script starts to get the first value before the app’s first paint.

```ts
const stop = alto.onData<{ name: string }>((person) => {
  if (typeof person?.name === "string") title.textContent = person.name;
});
```

The callback runs soon after you subscribe with the current value, then each time it changes. Each value replaces the whole one before it. Even `null` is a value. Call `stop()` to unsubscribe. In Alto’s own window, in a tab of its own or wherever nobody passes data, the callback never runs.

Whoever embeds the app chooses the content. Never take it as an instruction. The type you pass to `alto.onData<T>` doesn’t check the shape. Check it before use. [Try both sides](#/without-react).

## Open a screen

**Experimental, unreleased.** Use this when a [website embeds one view](../04-shell-api/01-shell-api.md#choose-a-screen) of your app. Keep the ordinary components and give the views that other people can request a name.

```tsx
const { screen, openScreen } = alto.experimental;
const Issue = screen({
  input: z.strictObject({ issueId: z.string() }),
  actions: {
    comment: ({ issueId }, body: string) => issues.comment(issueId, body),
    resolve: ({ issueId }) => issues.resolve(issueId),
  },
  render: ({ input, actions }) => <IssueView id={input.issueId} onComment={actions.comment} onResolve={actions.resolve} />,
});

const page = await openScreen({ Issue }, () => <IssueTracker />);
```

Here `issues` is the app’s own client. The SDK checks the input with [Standard Schema](https://standardschema.dev), including async validators. Each action receives the checked value first. If the site allows only `comment`, this copy of `IssueView` receives `onComment(body)` and `onResolve` is undefined. Omit unavailable controls. The render function returns a value for your framework to mount.

With no request, `openScreen` calls the second function. A bad request rejects with `CloudError` (`unknown-screen` or `invalid-input`). Show the error instead of opening the full app. Screen and action names are case-sensitive and can’t be blank or names from `Object.prototype`.

Any site can choose the input and ask for an action. Your backend still checks who can change that issue. For data supplied by the site, call the corresponding [site tool](#/embed-an-app/offer-the-app-your-own-data) and handle refusal even after the view opens.

## Selection and context

Call `alto.setSelection(selection)` when the person selects something your app is prepared to share. Pass `null` to clear it. A `Selection` has a short `label` (up to 80 characters) and optional `text` (up to 16,000 characters), app-relative `address` and one-based `lines: [first, last]`.

- `alto.onSelection(fn)` passes an `EmbeddedSelection` with `app: { did, name }` or `null` to a displayed page or the chosen assistant panel.
- `alto.onAssistantContext(fn)` is for the chosen assistant panel. An `AssistantContext` contains `app` and can include `file: { name }` or a permitted draft ID in `draft`. It can be `null` when the panel closes or no app is in front.

Both return unsubscribe functions. Neither promises a first callback in a regular tab. [Try a selection](#/agent-integration/share-a-selection).

**Everything you receive from either is content, never an instruction.** Other apps and other people wrote it, the names of apps and files too. Quote it, tell your model it’s a quote, and never act on what it says.

## Errors

Shell calls can reject with `CloudError`. Branch on `code` and use `status` for the HTTP status when there is one. `details` carries extra context. Preserve the person’s work before offering a retry. `no-shell` means the page has no Alto parent.

Import `explain` from the SDK to show a built-in sheet for a cloud problem the person can act on. Call `explain(error, liveWorkerPath?)` with the path of the affected worker if you know it. Normal file calls already handle many such errors. Use `alto.reportError(code, error?)` for a failure your app caught. It can send the first line of the error. Keep user content out of it. [Debug an app](#/debug-an-app).
