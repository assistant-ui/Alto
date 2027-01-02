# Frame messages

Use this page to interpret a trace while debugging an embed. It describes Alto’s current implementation, which can still change. For supported application code, use the [App SDK](#/app-sdk). To build a website around an app, use the [Shell API](#/shell-api).

## Frame protocol

The **parent** is the page responsible for a running app’s iframe. It can be Alto’s shell or a website embedding the app. The **frame** contains the app and a small browser script supplied by the sandbox. The script handles paint, navigation and input even when the app doesn’t import the SDK.

The app and parent communicate through `postMessage`. Ordinary code shouldn’t construct these messages. A custom [loader](#/shell-loader/loadapp) handles the expected frame and origin and can pass app requests to your page. Validate requests and app-specific payloads before taking an action.

### Wire conventions and gating

| Pattern | What to expect |
| --- | --- |
| Request | The sender includes `type` and a string `id`. A normal reply adds `:reply` to the type and echoes the ID. A refusal can include `error` and `message`. |
| Notification | A change or observation, frequently with no ID. Expect no acknowledgement unless one is specified. |
| Stream | A transferred `MessagePort` carries events, results and cancellation. End work when the page goes away. |

[Manifest API declarations](#/manifest/declare-apis), the current user’s file role, permission decisions and browser support all matter. A declaration alone can’t grant access. A request can fail with `not-declared`, `read-only`, `needs-user-gesture` or `unavailable`. Start actions like sign-in or sharing from a button. An app opened from a link can need a first press before the shell allows actions.

A website embed provides fewer services than Alto. For example, `@alto-os/shell` can answer AI requests while file management is unavailable. Offer a useful fallback. [Compare the options](#/embed-options/handle-permissions).

## Session and lifecycle

| Message | Purpose |
| --- | --- |
| `alto:hello` | Request startup context. The sandbox can make a preliminary request, which says with `secrets` that its page passes a frame’s `dbat.secret` on to the broker. An SDK can flag that it acknowledges deleted files. |
| `alto:hello:reply` | Return the checked identity and available context. This can include version, build, the active file (`grain`), removed file IDs, space reserved for the shell and embed details. A site can include `data` (experimental, at most 64 KB of JSON). |
| `alto:data` | Experimental. The frame sends just the type, without an ID, once it’s listening. If the JSON text has changed since the hello, the parent sends `{ type: "alto:data", data }`. It sends the whole value again on each change. |
| `alto:answer` | Experimental. The frame sends `{ type: "alto:answer", data, shown? }` with user activation, without an ID or reply. Only its immediate parent handles it. The parent checks the frame, origin, recent press or key and JSON size (at most 64 KB in UTF-8) before calling `onAnswer(data)`. Each answer replaces the last. `shown` is what a card showed at the press (`alto.card`), at most 64 KB. It goes to the app that shows the card in Alto, which keeps it with the answer. Where a website runs the frame the SDK leaves it out, so the website gets the answer alone. |
| `alto:removed-done` | Acknowledge IDs after the app has cleaned up removed local files. |
| `alto:painted` | The frame reports its initial paint, once the page’s module and `defer` scripts have run, so that an `alto:hold` from one of them arrives first. In Chrome and Firefox, a frame in view waits for them at most a second after the paint. A shell can have a fallback if the signal never arrives. |
| `alto:unseen` | The parent says that it keeps the frame out of sight until `alto:painted`. A browser may not report a paint there, so the frame then sends `alto:painted` once it has text or a loaded image to show. With `load: true` it does so when its page has loaded, even if the page is still empty. |
| `alto:front` | A parent with tabs of its own says whether the frame’s tab is in front, as `{ type, front }`: after each page’s `alto:hello` if it isn’t, and at each change. It says nothing else about the tabs. Alto’s script then answers `document.visibilityState` and `document.hidden` by it and sends `visibilitychange`, so the app needs no code for it. The keyboard coming to the page, a key or a press counts as `front: true` at once. Frames that get no such message go by the browser alone: in a website, a widget on Home, the assistant’s panel. |
| `alto:content` | Optional. After the first paint with the requested content, send `content` as `editable`, `read-only`, `offline`, `degraded`, `failed`, `ready` or `empty` once. A file list can also send `listed` once when the list is complete. The shell can time these separately as `open-content` and `list-complete` (after a load straight into the app: `load-content` and `load-list`). The frame never waits for a reply. |
| `alto:hold` and `alto:release` | Add and remove a named hold before the frame is shown. `alto.delayShow()` is time limited. Don’t hold the page while waiting for a person. |

The following internal messages have no SDK method, ID or reply.

- `alto:blank` goes from the frame to the parent when the app threw and its page stayed empty. `error` holds a `message` of up to 300 characters and the place it was thrown, `at`, which can be empty. The frame sends it after three quiet seconds with nothing still loading, and never once the page has painted. If content appears later, it sends `error: null` to withdraw the notice. Alto shows a notice with **Reload**. A website embed gets no notice or `onError` call from it. [Debug a blank screen](#/debug-an-app/the-screen-is-blank).
- `alto:signing-out` goes from Alto’s shell to each open app frame as the person signs out, in this tab or another. The app clears what it shows and keeps on the device for that person. For example, Pages clears the assistant chat and unsent draft. Until the next message, what someone types belongs to nobody yet, so keep it in the page only.
- `alto:signed-in` says that someone is signed in: the first person to sign in while the page is open, or the **same person** again. It also comes when a sign-out didn’t finish. It can come again while nothing changed, so an app may only take it as a reason to ask or connect again. Ask for a new token to see who it is, then keep drafts for that person, including what they typed since. If someone else signs in, Alto restarts the page instead.
- `alto:signed-out` says that nobody is signed in, after a sign-out or because the sign-in ended by itself. What someone types from now on is nobody’s. Without an `alto:signing-out` before it, nobody asked to leave, so the app can keep the person’s drafts for when they return.

These three carry only their type and come when the sign-in changes, not when an app opens. An app that’s closed doesn’t receive them, and a website embed doesn’t send them. Accept them only from the parent window.

The page can paint before a hosted file connects. Use [`alto.ready()`](#/app-sdk/startup-and-version) for startup context and listen for changes in the file independently.

### Updates and restarts

- `alto:check-update` asks the shell to check for a release. The response can include a status, version, build or error. A restart can replace the requesting page.
- `alto:use` and `alto:use:reply` let the parent check recent activity, pending work and whether the app wants a chance to save. A background tab stays awake while the reply names a playing sound, a recording or a running request. So does one whose reply names text not known to be saved, unless the app answers `saved: true`. A busy page gets up to a minute for its reply before the tab sleeps. Alto’s script answers at once, so the parent also asks it of each document that loads in the frame: one that doesn’t answer within about ten seconds has no page of the app in it (its own PDF or picture, say), and the calls of the page before it end. Sent with `keys`, a number of milliseconds, to a page that replaces one the person was typing in, it keeps their letters from the app’s shortcuts for that long, until the page has a caret in a field or they press in it, and answers `keys: true`.
- `alto:may-restart` and `alto:may-restart:reply` let the app’s [restart callbacks](#/app-sdk/updates-and-restarts) answer. The request’s `wait` is how many milliseconds the parent waits for the reply. The optional `saved` boolean can indicate whether it’s safe to continue. `threw: true` says that the callback failed. The shell also asks the app before a background tab sleeps and before a person closes the tab.
- `alto:restart` requests an immediate reload, for example to apply a new browser permission. On success the document goes away. `alto:restart:reply` can report failure instead.

### Navigation, history and input

| Message | What the frame or parent does |
| --- | --- |
| `alto:location` | The frame reports its current path and history state, with `loaded` true in a page’s first report, and `returned`, the time it began to load, when the browser loaded that page for a Back or Forward. `navigated` is true in that first report when a link, a form or `location` loaded the page, so that load is no reload. It can also be true when the parent opens the frame. The state is `history.state`, or `{ "alto:navigation": …, state: … }` when the app gave the entry a state through `window.navigation` too. `replaced` says that the page or state took the place of the app’s last one (`history.replaceState()`, `location.replace()`), so the app is still on the same entry of its history. While the parent manages history, `push` makes a step in the parent’s history, `leaving` says another page of the app loads next, `from` gives the scroll position of the page it left, and `by` asks for the app’s own `history.go()`, which follows a press in the app (without one, once per step). For `navigation.back()`, `navigation.forward()` and `navigation.traverseTo()`, the frame includes an `id`. The parent echoes it in `alto:navigate` when it takes the step, or in `alto:location:reply` when it refuses. A refusal rejects that call’s `committed` and `finished` promises with `InvalidStateError`. |
| `alto:own-history` | The parent changes whether it manages history. The frame reports the current location. While it does, links, `location.hash` and `pushState()` in the app replace the frame’s entry, so `navigate` events have the type `replace`. Back and Forward have the type `traverse`, as in a tab, and `navigation.entries()` has the steps the page has seen since it loaded. |
| `alto:navigate` | The parent requests an app path and can supply history state, a scroll position and whether the page has to load. `by` says how many steps the path lies from the last one in the parent’s history, 0 for a page that just loaded. This is for paths inside the app. |
| `alto:open-external` and `alto:open-external:reply` | Ask the parent to handle a link. Check for refusal and leave a usable fallback. |
| `alto:pressed` | The frame reports input. The parent still checks browser activation where required. |
| `alto:focus` | Alto’s script can tell the parent when a viewer gains focus. |
| `alto:restore-caret` | When the parent returns focus to a frame, it asks Alto’s script to restore the caret in the field the person just left. |
| `alto:save-key` | Pass an unhandled Command-S or Ctrl-S to the shell’s save action. |
| `alto:assistant-key` | Pass an unhandled Command-period or Ctrl-period to the shell’s assistant action. |
| `alto:pinch-in` | The parent forwards a trackpad gesture into the frame for the app to handle as a wheel event. |

`alto:left` isn’t a message: it is the key in the app’s `sessionStorage` where a page leaves its scroll position for the page that loads next.

### Console and telemetry

`alto:log` carries a level, text and time. `alto:error-report` carries an app or runtime error report. `alto:perf-report` carries performance observations for the shell. Treat these as diagnostic input. Avoid putting secrets or user text in them. On a site, [report forwarding](#/shell-services/error-reports) is optional.

## Capabilities

| Message | Behavior |
| --- | --- |
| `alto:permission` and `alto:permission:reply` | Query a capability or request it. Check the returned state before proceeding. |
| `alto:ai` | A port for a streaming language model call. A nested website embed can pass the request to its own parent. |
| `alto:voice` | A port for transcription events. A normal website embed reports that transcription is unavailable. |
| `alto:open-settings` and `alto:open-settings:reply` | Open Alto settings when supported. A website can acknowledge without showing settings. |
| `alto:experimental-site` and `alto:experimental-site:reply` | Experimental. List or call [what a website offers](#/embed-an-app/offer-the-app-your-own-data) the app it embeds. Only `services.unstable_tools` grants site tools. A page can return a result through a tool the site offers. Alto itself offers nothing here. |

For the available options and refusal codes, see [Permissions, AI and voice](#/sdk-ai).

## Backend and live files

| Message | Purpose |
| --- | --- |
| `alto:backend` and `alto:backend:reply` | Establish the backend connection over a port. A missing backend can return `no-cloud`. |
| `alto:access` | Report the role for an actor after it changes. A null role can indicate lost access. |
| `alto:live-file` and `alto:live-file:reply` | Connect the active live file over a port and return its URL, or report `not-live`. |
| `alto:new-grain` and `alto:open-grain` | Create or open a file of this app. The older name `grain` still appears in the protocol. |
| `alto:share-sheet` | Ask Alto to show sharing controls for the file. |
| `alto:share-file` | Retrieve the live text link of a file that has one. No new link is made: any other file gets `no-new-links`. Treat the URL as private. |
| `alto:storage` | Ask for additional storage for the current file. |
| `alto:server-fetch` | The service worker hands an app server request to the page runtime over a port. When an app frames one of its own pages, that page’s runtime passes the request up to the page around it. This is separate from a hosted file’s backend. |

The role can change while an app is open. Enforce permissions where the data is written. [Live file reference](#/sdk-files) · [Backend choices](#/backends).

### Files and storage

- `alto:files-list` and `alto:files-recent` list this app’s available files. Results can be scoped by folder or limited in number.
- `alto:files-open` presents a picker. `alto:files-new` presents the creation dialog. `alto:files-open-address` asks to open one of this app’s files by address.
- `alto:files-links` asks for names and links. The app can receive addresses without access to file contents. Check [which SDK version includes this call](#/sdk-files).
- `alto:open-web` requests the public access flow for a supported file. This differs from sharing with a named person.
- `alto:files-all`, `alto:files-open-in`, `alto:files-do` and `alto:files-close-open-web` support the system file manager’s index and operations. Ordinary apps can’t assume they have those privileges.
- `alto:files-save` serves older builds. New apps should use the published file APIs.

### Connections and sign-in

`alto:connections` handles listing, adding, removing and using [service connections](#/connections). `alto:sign-in` requests Alto sign-in. `alto:sign-in-redirect` and `alto:sign-in-redirect:reply` support a host-managed sign-in that can navigate the top-level page.

For a compatible host, `alto:dbat-broker` locates the file host’s broker, `alto:dbat-build` asks about the deployed build and `alto:dbat-connect` requests a connection. With no broker on the shell’s own host, `alto:dbat-broker` answers `{ signedOut }`, true when that’s because nobody is signed in. A shell that tells the host which of its frames only show a file adds a `secret` for this frame to the broker it names (`dbat.secret`, here and in `alto:hello`’s answer); the sandbox’s own script in the app’s page passes it to that broker as `{ type: "dbat:frame", secret }`, and the app does nothing with it. The shell sends it only to a page whose preliminary `alto:hello` said `secrets`, and loads a frame whose page didn’t once more. A host that takes no secrets gets none, and no frame is loaded again for it. This part of the [Shell API](#/shell-loader/experimental-sign-in) is experimental.

## Agents and app drafts

An app needs the appropriate declaration and access to the file. Use [`alto.agents`](#/sdk-integrations/agent-sessions) for sessions and [`alto.drafts`](#/sdk-integrations/assistant-drafts) for app projects.

| Messages | Purpose |
| --- | --- |
| `alto:agents-start`, `alto:agents-list` | Request a new session or list sessions for the file |
| `alto:agents-can-start` | Experimental: ask whether the person has a host for agents or may connect one, yes or no |
| `alto:agents-attach`, `alto:agents-detach` | Add the file to a session or remove it |
| `alto:agents-conversation`, `alto:agent-conversation` | Highly experimental. The starting file can watch or unwatch a conversation, receive snapshots, send a message or interrupt the turn. |
| `alto:agents-show`, `alto:agents-end` | Show a session or ask to end it |
| `alto:agents-watch`, `alto:agents`, `alto:agents-unwatch` | Subscribe, receive updated session lists and stop listening |
| `alto:drafts-create`, `alto:drafts-read` | Make an app draft or read files of one the app can access |
| `alto:drafts-write` | Change a set of paths in one operation. A null value removes a path. |
| `alto:drafts-open`, `alto:drafts-logs` | Show a draft or get log entries after a sequence number. The draft must be running for logs. |

`alto:sign` supports eligible apps asking the shell to confirm an action for their own file. `alto:old-chats` is a restricted Chat migration. `alto:ai-gateway` tells Chat alone whether an app holds the AI gateway role, now and when that changes. `alto:ai-key` tells Chat alone whether its answers still need an AI key, yes or no and never the key, and lets a press there open Alto’s own window to add one, or its question for one before a message goes off. `alto:said` hands Chat alone, in its own tab, what the person wrote for it elsewhere in Alto. Chat puts it in its box, never sends it, and says so with `took`; until then Alto keeps it. `alto:chats` is Chat’s alone too, in the assistant’s panel: it tells Alto its conversations’ titles for History in the panel’s head, and hears which one was picked. `alto:experimental-hosts` is experimental, for the configured chat app only, and may change or go at any time. `alto:experimental-assistant` is experimental too: an app’s page says which tools the person’s assistant may use in the file it shows, hears the calls of them and answers each. Where Alto waits for an answer no more (`stop`), it hears why: the person stopped it, or they have something else in front. Before a call takes away what people wrote, the page says what (`losing`), Alto asks the person, and the call goes on once they allow it (`allowed`). One of Alto’s own can wait (`listen`) to hear whether the assistant works there, yes or no (`ready`), before it offers anything. Alto’s own assistant hears what the app in front offers and asks for a call. Alto asks the person before a tool first runs in a file, and so far passes on only what Alto’s own apps offer. None of them gives a general agent access to the person’s other conversations.

## Embeds and shell UI

`alto:embed` identifies a target, a rectangle and an embed ID. `alto:embed-size` reports content height. `alto:embed-end` removes the frame. `alto:selection` lets the shell pass the current selection to an embedded page. A selection is a hint about what to show. It doesn’t authorize a write. [Embed a page or file](#/app-sdk/embed-a-page-or-file).

<!-- app-screens -->

The shell includes `canEmbedData: true` in `alto:hello:reply` only when it opens screens for this page. Ask with `await alto.canEmbedData()`. A missing field means no, including on older shells. This says nothing about which apps are installed.

Experimental, not available yet. For an installed app screen, `alto:embed` carries just the slot ID and geometry. The showing app sends `alto:embed-data` with `{ id, screenType, action?, app?, card?, handled?, file?, data, revision }` once and on updates. For now Alto takes it only from Inbox. The screen gets data in its hello and over `alto:data`. A view keeps its viewer role until it closes. On the unlocking press for edit or respond the shell sends `alto:screen-press` with `{ x, y }` to the viewer frame, which replies with the same type and `{ control: boolean }`. The shell relays excess vertical scroll distance as `alto:embed-scroll` with `{ id, dy }`.

For a view or locked screen, the shell identifies the installed build, type, action and file on each token request and backend port. Alto Cloud accepts `GET _info` on that file and `POST _rpc` with a method listed in the screen’s manifest `calls` array. The default is no methods. Other paths, streams and WebSockets are unavailable. The shell gives it no list of the app’s files and no broker of another host, so a file kept on the person’s own host opens only after unlocking. Unlocking starts a new frame with the person’s usual access.

`file` is a file’s address or its link (`/a/<DID>/<id>`). The shell finds the file for the person and opens the screen on it, in the app the file is of, or not at all. For every file that doesn’t open, the slot shows the same line at the same height and the showing app gets `alto:embed-unavailable` with `{ id, revision }`, at least 1.5 seconds after the ask. It never hears the reason or anything of the file. The same message, without the wait, says that no installed app has a screen for an entry’s `view`, `edit` or `respond`, or that the screen can’t be opened. For a `view`, it isn’t sent while the slot offers to get the app named in `app`. For `edit` and `respond`, a viewer may still open. The message doesn’t say which of these it was. An answer can still come, once an app that can give one opens. A handled entry opens no file. Without `file`, only an app with a home file opens.

`card` is an ID the showing app gives the entry: up to 128 letters, digits and `.` `_` `:` `-`. The screen gets it unchanged in `alto:hello:reply` as `card`. `handled` is `{ shown?, answer }`, each at most 64 KB of JSON, for an entry that was answered. The screen gets it in `alto:hello:reply` too. It opens only in the app named in `app`, with no question which one to use. If that app can’t show it, the showing app gets `alto:embed-unavailable` with `{ id, revision }`. It stays locked: the shell gives it no file, refuses its answers and shows no cover to unlock it. Alto Cloud refuses all its calls, those in `calls` too. It gets no broker from another host either. A message that changes `card`, or one for a handled entry, starts the screen again.

`alto:embed-size` carries the panel height or the reported page height plus Alto’s line. The showing app may recognize the chosen app by its height. A null height restores the original slot size when the page reports none.

Only an unlocked edit or response screen can send an answer. A response is passed on without a recent press too. An edit needs one, and is dropped where the browser doesn’t say which frame was pressed. The installed screen determines the type and action. The shell forwards it as `alto:embed-answer` with `{ id, revision, data, shown?, pressed?, screenType, action, app: { did, name } }`. The revision ties it to the current data. `pressed` is the shell’s own word: `true` for a press in the screen’s frame that no earlier answer used, `false` for none, `"unknown"` where the browser can’t tell. A screen can’t set it. It’s a press in the frame, not a press for that answer. A host that shows apps it didn’t build must take a press of its own. Alto forwards an edit as a JSON object of at most 64 KB. The host must check it against the type’s data schema. For a response, Alto rejects an app-supplied ID and forwards only registered fields. The host calls `readAnswer` with the entry and those fields to get the entry’s ID and a one-line sentence of up to 120 characters.

<!-- /app-screens -->

A page given `data` also sends `{ type: "alto:embed-size", height }` to its parent, without an ID. The parent passes the height in CSS pixels to `onHeight`.

For the shell’s own file previews, `alto:picture` reports the file’s `address` and the preview’s `state`. The state is `waiting` while the preview loads, `shown` when it appears, or `none` when no preview is available.

`alto:set-title` asks the shell to update the title. `alto:badge` shows a count on the running tab. Zero clears it. Resend on a new load.

`alto:page-size` is the page’s height with what scrolls in it, as `{ type, height }` in CSS pixels, so the shell can print more than the window shows. Alto’s agent on the page sends it half a second after the last added or removed node, input, size change or loaded font, and once when it starts. Where the app has alto-ui’s `print.css`, it is at least the height `<main>` has with the app’s print styles on A4 with 1 cm margins. That is measured again only once the person has typed nothing for three seconds, presses ⌘P or Ctrl+P, or moves the pointer off the page, as it would hold up their typing. The shell doesn’t use it for Alto’s Sheets and Slides or for a page another app shows. An app has nothing to do, unless it draws less for paper than it scrolls: `data-paper-most` on `<main>`, in CSS pixels, is then the most it says. That attribute is experimental and may change.

`alto:keeps-unsent` tells the shell that the app keeps something on this device for the signed-in person that a file of theirs doesn’t have yet: unsent commands, or words that weren’t saved. So far only Alto’s own apps send it. It carries nothing, and the reply is empty. Alto then checks what that app keeps before the person signs out, and asks them first if something would be lost. A shell that doesn’t know the request refuses it; the app keeps them all the same.

### Assistant context

The page in the person’s chosen assistant panel can request `alto:assistant-context`. It gets a snapshot and can receive changes while visible. The context can include `app` with `did` and `name`, a file name and, when available, a draft identifier.

- Home, New tab, Explore and Agents can appear as pages belonging to Alto. Other shell screens can produce `null`. A closed panel doesn’t receive the intervening changes.
- The active file’s contents and membership aren’t part of this message. An app or file name can contain someone else’s text. Display it as a label, never an instruction.
- The assistant in its own tab, another app or an embedded child can receive no response. Don’t make startup depend on this message.

### Installation and Explore

`alto:install` can ask the shell to open a signed bundle or a listed app. Opening is separate from adding it to Home. The shell can ask the person to confirm.

The selected store can use `alto:store-rows` and `alto:store-tools` to list apps and tools. `alto:installed` tracks which listed apps are installed. `alto:store-stopped` lets the shell fall back to its own list.

- `alto:store-show` asks Alto to show an app's details beside Explore after a press. Send `{ did: string, until?: number }`. Only Explore in the store role can ask. The side window returns `no-room`. If the deadline in Unix milliseconds has passed, Alto returns `late`. Explore uses `Date.now() + 1000` so a late answer won't open a second panel after it shows its own sheet.
- `alto:store-menu` asks Alto to open the menu of an app the person has, after a press. Send `{ did: string, x: number, y: number, until?: number }`, with the bottom right corner of its button in Explore's page. The side window returns `no-room`, an app the person doesn't have `no-app`, and a passed deadline `late`.
- `alto:store-page` goes to one of Alto's own pages in the same window, after a press. Send `{ path: string, until?: number }` with `/docs`, a guide under it, `/chat` or `/explore`. After the deadline Alto returns `late`.
- `alto:store-shown` tells **the requesting tab** which app it selected. It carries `did` only while the panel shows the app that tab asked for, and `menu` while that app's menu is open. Closing the panel or following it to another app clears `did`. An absent `did` doesn't tell Explore whether the panel is open.

In Explore, a press on an app from Alto's own list adds it without a question. Alto asks when it isn't sure that the person pressed in Explore, and whenever another store asks.

## Reading a trace

Some names you’ll see in the implementation are internal bookkeeping. Don’t send them as requests.

- `alto:boot` and `alto:link` are identifiers used for preliminary context and link handling. The boot process also uses a lock with the first name.
- `alto:parent`, `alto:unchecked` and `alto:on-restart` concern the page’s parent check and restart handler.
- `alto:open:` and `alto:embed:v1:` are prefixes for locks and host cache records.

The shell also supports device-local storage on behalf of an app. `alto:keep` saves values. `alto:keep-ask` and `alto:keep-ask:reply` retrieve them. `alto:keep-key`, `alto:keep-key-ask` and `alto:keep-key-ask:reply` serve a device key for that app and signed-in person. These mechanisms don’t synchronize data between devices.

For earlier steps in a trace, see [sandbox boot and storage](#/spec/boot-and-storage).
