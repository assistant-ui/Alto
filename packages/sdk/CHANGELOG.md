# @alto-os/sdk

Versions below 0.0.1 (0.0.50 and down) were published as `@assistant-ui/appos`, and spoke the names of their time: the
`appos` object and manifest member, `appos()` and `withAppOS`, `appos:` messages, `x-appos-*` headers, `/__appos/` and
`/_appos/` paths, and the `appos-pack` and `appos` commands. Their entries below use Alto's names for the same things.
0.0.1 still had `appos()`, `withAppOS` (with `AppOSPluginOptions` and `AppOSNextOptions`) and the `appos:` messages,
`x-appos-*` headers and `/__appos/` paths; 0.0.2 renamed them.

## Unreleased

- Highly experimental: it may change or go at any time. An app can read the agent sessions it starts, live, and stop
  their turns: `alto.agents.watchConversation(id, fn, onError)` and `alto.agents.interrupt(id)`, for sessions with
  `conversation` in `alto.agents.list()`. Only the app and file that started the session can, and only for the person who
  started it. Messages are `unstable_AgentMessage`. Sessions started before this have no `conversation`.
  `interrupt` rejects with `try-again` while the agent starts or when the host can’t stop it just then, `idle` when no
  turn runs, and `unsupported` where the host’s program doesn’t take it from apps yet.
- Highly experimental: it may change or go at any time. An app can write to the agent it started:
  `alto.agents.send(id, text)`, for sessions with `writes` in `alto.agents.list()`, up to 8,000 characters and 10 messages a
  minute, stops among them. The agent is told that the app wrote it, not the person. It rejects with `unsupported` where
  the host's program can't tell the agent that yet. An `unstable_AgentMessage` of the app's has the `role` `app`.
- `alto.agents`: `why` is `"asks"` whenever a session's agent waits for the person on its host, and not only for a yes to its
  start: also at a permission, a sign-in or another question there. Its `state` can be `"error"` meanwhile, and `send` and
  `interrupt` reject with `try-again` and a message that says what it waits for. An agent that ended has no `why`.
- A file with a large state opens on a slow connection: the page waits as long as the state needs at 200 kbit/s, up to 8
  minutes, where it gave up before. A file in Alto Cloud needs `statewire` 0.39.4 in its backend, one on your own computer altod
  0.0.12. Your page needs nothing but this version.
- In Alto Cloud, a call to a LiveWorker that isn't answered within half an hour no longer keeps the backend running. Alto
  does this: no update is needed.

## 0.0.22

- A Vite build with `alto({ manifest: false })` stops when `index.html` links no web app manifest, as `withAlto`'s does.
  Before, one was made all the same. Link yours, or leave the option out.
- Experimental `alto.liveWorkers.create(className, { title })` suggests the new file’s name. The second argument is
  optional. The app can still use `alto.setTitle` until the person renames the file. Older shells and hosts may ignore it.
- `withAlto`: an app whose start page is a static one in `pages/` (`pages/index.tsx` without `getStaticProps`) builds.
  Before, `next build` ended with `An app needs an index.html at its root`.
- `withAlto`: an app with `output: "export"` builds, and its links open pages without loading the app again. The bundle
  holds the files of `out/`. Before, `next build` ended with the same error.
- `withAlto`: `next build > build.log`, and any run that writes its output to a file, ends as it does in a terminal. Before,
  when a route handler's code had an error or a warning to show, such a build failed with `The service was stopped`, and
  nothing said why.
- `withAlto`: `next build` now also names each page with paths that Next would build on request, as `app/post/[slug]` has
  unless `dynamicParams` is `false` (`fallback` in `pages/`). Alto has only the paths built ahead, so a link to any other
  opens the app's start page. Before, the build said so only when it had built none.
- `withAlto`: with `output: "export"` the bundle has Next's page where `public/` has a file of the same name, as `out/` does.
  An HTML file that a page imports keeps its address, and a `basePath` is refused, also when the start page is in `pages/`.
- `withAlto`: what the build advises fits how the app is built. With `cacheComponents` it no longer says to set
  `dynamicParams`, which Next refuses there. In an export, a value from `.env` that is in `public/` is said to be there.
- Experimental `liveWorker.oauth(client)`: a sign-in counts only with the client it was made with. When a file's owner takes
  their own client away and gives it again, files sign in anew. The host does this: no update is needed.
- Experimental `alto.agents`: a session that this file didn't start is named by its agent and the day it began, such as
  “Codex, Dec 15”. Alto does this: no update is needed.

## 0.0.21

- Takes `statewire` 0.39 beside 0.38.16. In `statewire` 0.39 a tool made with `tool()` from `statewire/mcp` refuses an
  argument it doesn't declare; its notes say how to keep one open. Nothing else changes, and your app needs no new build.

## 0.0.20

- If your app has `statewire`, update it to 0.38.16 together with the SDK. npm refuses this version beside an older one.
- Experimental: an app screen that only views, or that is locked, calls only the LiveWorker methods listed in its `calls`,
  and gets a 403 for any other. List what it calls there, then build again.
- An app whose host has nobody signed in says "You aren't signed in to Alto here. Sign in to go on." in the error
  `login_required`, in place of "Sign in to your Alto host first." Your app needs a new build for this.
- Experimental: it may change or go at any time. `unstable_useMcpEvent` from `@alto-os/sdk/statewire/mcp`: Statewire's own with `onOpen`. In an agent session an agent now
  hears only the events it subscribed to; `onOpen: true` subscribes it to this one as your file is opened. Mark what an
  agent opens your file for, five events at most. The agent and the person can end it. Needs `statewire` 0.38.16.
- In Firefox, a save that an app sends with `alto.backend.fetch` or `liveWorker.fetch` as its page is hidden (`visibilitychange`)
  arrives when that is because the tab closes. Firefox says so before `pagehide`, and such a save was lost. Your app needs
  a new build for this.
- A file that an app reaches only through `alto.backend.connect` counts as opened in Alto once the socket opens, as it
  does after a successful `alto.backend.fetch`. Before, Alto could cover the page of such a file when the file was gone;
  now your app's own words for a lost connection are what show. Your app needs a new build for this.
- In Firefox 148 and later, an app that a site serves itself and frames with `referrerpolicy="no-referrer"` reaches that page
  again. Before, its messages failed with a `SyntaxError`.
- Experimental. `alto.card({ live, draw })` makes a page a card: open, it follows what it is about, and once answered with
  `alto.card.answer(value)` it stays as it was at the press. `alto.embedData` takes `card`, the entry's own ID, and `handled`,
  the answer and what was shown then, and its `onAnswer` gets what was shown as a third argument.
  `from.pressed` says whether Alto knows of a press in the screen.
  With `file`, the screen runs on that file. `onUnavailable` runs when that file can't be opened, when the
  app that answered can't show an answered entry, when its screen can't be opened, and when no installed app can show, edit or answer one.
- Experimental. `alto.answer(value)` returns whether the answer was sent: `false` when the last press is too long ago.
- Experimental. `alto.canEmbedData()` resolves to `true` if the shell opens screens for this page and `false` otherwise,
  including on older shells.
- Experimental. `liveWorker.oauth(client)` signed out can have the `error` `"refused"`: the provider doesn't accept the
  app's OAuth client. If the file still has a sign-in that couldn't be renewed for that reason, `signOut()` removes it.
  Before, such a file went on saying `signed-in`.
- Experimental. A file can sign in to several accounts of one provider: give each client passed to `liveWorker.oauth(client)`
  and `env.alto.oauth(client)` an `account`, a name of your own. On a host from before this, `liveWorker.oauth(client)` rejects
  with `"unsupported"`, but `token()` in the backend ignores the name and answers the token of the client without one. Use a
  name in the backend only once the page found it signed in, and check whose account a token is before you act on it.
- `alto.embed`, `alto.embedFile` and `alto.embedData` now follow their slots when content above them grows or shrinks.
- With `statewire` 0.38.13, a command over 8 MB is refused on its own ("Too large to save (over 8 MB).") and the
  commands after it are saved. Commands that waited while the connection was silent are saved even when together
  they come to more than 8 MB.
- `alto.experimental.assistant` (experimental: it may change or go at any time): a tool may say with `loses(input, { turn })`
  what a call takes away of what people wrote. Alto shows the person that and asks before the call runs. `turn` is the same
  for all calls of one answer, to add up many small losses. `execute` gets it too.
- `alto.experimental.assistant.offer` (experimental): a tool may answer with a `picture`, the `data:` address of a PNG, JPEG, WebP or
  GIF, which the model looks at. It counts towards the 240,000 characters of an answer, and the conversation doesn't keep it.
- `alto.experimental.assistant.offer` (experimental) takes `selected` and `undone`: that something is selected on the page, and
  that the person took back something the assistant changed. The assistant then reads again before it answers.
- When a file opens or closes beside an app, the step the app is on keeps the app's `history.state`. Before, that step
  lost it, and Back to it reached the app as a `popstate` with `null`: a Next.js app changed its address and went on
  showing the page it came from, and so did an app of several HTML pages. This holds for every app, whatever version it
  is built with, and needs no new build.
- An app that takes two history steps shortly after each other (a redirect, a new document that gets its own address)
  stays at the second one. Before, Alto could send it back to the first, with a `popstate` that nobody caused, lose that
  step's scroll, and undo the next link to another page. Such a link could also be undone after quick Backs, and after a
  tapped notice had opened a page of the app that was showing. An app that starts while the person goes on to another no
  longer gets that one's address. This holds for every app, whatever version it is built with, and needs no new build.
- In Alto, a link to one of an app's own pages that opens in a new tab (`target="_blank"`, ⌘-, Ctrl- or Shift-click, the
  middle button) opens the same file on that page there. Before, the tab said "No app is loaded in this sandbox." A link
  with `target="_top"` or `_parent` opens in the app's frame; in Chrome it did nothing. `alto.openExternal` takes such a
  page's address too. On another site that shows the app all of this is as before. This holds for every app, whatever
  version it is built with, and needs no new build.
- What `alto.embed`, `alto.embedFile` and `alto.embedData` show also stays over its slot when the slot moves and nothing
  changes size, all the way through a slide: a drawer, a dialog, a carousel, a box with a new `transform`, margin, `top`
  or `left`. Your app needs a new build for this. An animation without an end isn't followed. `element.animate()` and a
  `:hover` or `:checked` without a transition are noticed only when something else in the page changes.
- In Safari, and in every browser on an iPhone or iPad, an app's requests to other servers carry the app's origin as their
  referrer, as in Chrome and Firefox. Before, they carried none: a YouTube video in an app said "Error 153" instead of
  playing, and a form sent to another server came with `Origin: null`. A `<meta name="referrer">` in the app's page still
  decides. This holds for every app, whatever version it is built with, and needs no new build.
- An app that routes by the browser's Navigation API (`window.navigation`) follows Back and Forward in Alto as on its own
  site: with Vue Router's `createNavigationHistory()`, preact-iso's `router/navigation-api` or a router of your own.
  Before, the address changed and the app went on showing the page it was on, a `replace` never reached the address bar,
  and `navigation.back()` failed. A step also keeps the state the app gave it there, except in Safari, which drops it in
  a frame. `navigation.entries()`, `canGoBack` and `canGoForward` know the steps the page has seen since it loaded. A site
  that embeds such an app hears of its steps in `onLocation` too. This holds for every app, whatever version it is built
  with, and needs no new build.
- When Alto loads its window again for a new version of itself, it asks your app first, as for a new build of the app:
  unsaved text, sound, a recording, a running call or a `false` from `alto.onRestart` keeps the window, and on Update your
  listener gets a moment to save. Before, all of that was lost as soon as the person looked at another tab. This holds for
  every app, whatever version it is built with, and needs no new build.
- In Firefox, an app that clears its `sessionStorage`, as many do when somebody signs out, and then loads another of its
  pages or reloads gets that page, as on its own site and in other browsers. Before, it ended on its start page. The same
  goes for an app that sets `window.name`. It takes Firefox 162 or newer, and an app that clears only in a `pagehide`
  listener still ends on its start page. This holds for every app, whatever version it is built with, and needs no new
  build.
- A background tab now stays awake while its app plays an `<audio>` or `<video>` with sound, records, or has a `fetch`
  other than GET or HEAD running, which sleep used to cut off. Sound outside the document (`new Audio()`) counts too, and
  an update of the app or of Alto waits for it as well; no app needs a new build for this.
- What an app sends with `XMLHttpRequest`, as axios, jQuery and most uploads that show their progress do, now counts like
  a `fetch`. While one other than GET or HEAD runs, an update of the app or of Alto and the sleep of a background tab wait
  for it, for up to ten minutes. Before, they cut it off. Once it is answered with a 2xx, the text it carried counts as
  saved. Before, a page that went on showing that text looked unsaved, and each update waited for the person. With
  either, text sent as `FormData`, `URLSearchParams`, form-encoded or in a `Blob` now counts as saved too; in a `Request`
  object it isn't seen. This holds for every app, whatever version it is built with, and needs no new build.
- An app that replaces its page while the person is elsewhere (`history.replaceState()`, a router's `replace`,
  `location.replace()`), such as a new document that gets its address once it is saved, is on that page after Back and
  Forward, and hears no `popstate` when it is there already. Before, Back put it on the page it had replaced: from Home
  or another app, also when its tab had gone to sleep, and over a step of the app beside it. A state taken away with
  `history.replaceState(null, "")` no longer comes back either. The page is kept when Alto itself loads again, too, but
  its newest state only if that is plain JSON of up to 5,000 characters: else the page comes back without it. This holds for
  every app, whatever version it is built with, and needs no new build.
- A background tab now stays awake while a field in your app holds typed text that Alto hasn't seen saved. Before, the tab
  went to sleep and the text was gone, with no question. Text counts as saved once Alto sees your app send it (`fetch`,
  `XMLHttpRequest`, a WebSocket) or store it (`localStorage`, IndexedDB), or once `alto.onRestart` returns `true`. Return
  that if your app saves in a way Alto can't read, such as an editor with a format of its own: its tab stays awake
  otherwise. Search fields (`type="search"`, `role="searchbox"`) don't count. A page that is busy when Alto asks now has a
  minute to answer before its tab sleeps, not a second. This holds for every app, whatever version it is built with, and
  needs no new build.
- An app that loads its own page again (`location.reload()`, `navigation.reload()`, "Reload frame") with something in
  `history.state`, where most routers keep a key, stays where it was scrolled and hears no `popstate`, as on its own site.
  Before, it came back at the top, or at the `#` of its address, with a `popstate` that nobody caused. A link, a GET form
  or `location.replace()` to the address the app is on opens that page at its top, without a `popstate` either. An app
  that sets `history.scrollRestoration = "manual"` is no longer scrolled as it loads again. This holds for every app,
  whatever version it is built with, and needs no new build.
- In Chrome, what an app sends to another server as its page goes arrives as it does from the app's own site: a `fetch`
  with `keepalive`, and `navigator.sendBeacon()`. Before, most of it was lost when the app was reloaded or closed or went
  to its own next page, and nearly all of it when the app had asked for nothing in the last half minute. So were the last
  saves by `alto.backend.fetch` and `liveWorker.fetch`, with what somebody typed right before a reload. This holds for
  every app, whatever version it is built with, and needs no new build.
- In Chrome, an app in Alto, or on a site that embeds it, no longer finds `showSaveFilePicker()`, `showOpenFilePicker()`
  and `showDirectoryPicker()`, as in Firefox and Safari. Chrome refuses these dialogs in a frame of another site. Before,
  an app that looked for them got a `SecurityError` at each press and could neither save nor open a file. Now it takes
  the way it has for browsers without them, such as a link with `download` or an `<input type="file">`. In a tab of its
  own, an app keeps them. This holds for every app, whatever version it is built with, and needs no new build.
- The `rootMargin` of an `IntersectionObserver` without a `root` counts in Alto as on your app's own site. Before, browsers
  left it out, as they do in any frame of another site: a list of contents marked the wrong section, a feed loaded more
  only once its very end was in view, and a header never heard that it was stuck. It counts where Alto shows your app
  itself, as in a tab or the side window. In a widget on Home, in another app and on a site (`embedApp`) it is still left
  out, so that what waits to be seen waits there too. So it is with `root: null`, for an app that wants the browser's own
  viewport, and beside `scrollMargin`, `trackVisibility` or `delay`. This holds for every app, whatever version it is built
  with, and needs no new build.
- An app that puts the caret in a field as it opens (`autofocus`, `input.focus()`, React's `autoFocus`) has it there in
  Alto, as on its own site, and what the person types first goes in that field. Before, it went nowhere until they
  clicked. In Safari the caret comes with the first key, whose letter goes in as well. `autofocus` works on the app's other
  pages too. In a `<dialog>` that is open from the start, give the field `autofocus`. On a site that embeds the app, the
  field has the caret once the site gives the app the keyboard. In Firefox, `focus()` as the app opens no longer takes the
  keyboard from a field of the site's. This holds for every app, whatever version it is built with, and needs no new build.
- An `EventSource` to your app's own server reconnects after its stream breaks, including in apps opened from a URL.
  Before, Chrome and Firefox closed it for good when the network changed, the laptop slept or the server restarted.
  In Chrome, a bundled app's server now receives `Last-Event-ID` on reconnect and can resume from there. For an app
  opened from a URL, Alto leaves out that header. Chrome and Firefox require the server to allow it through CORS.
  Offline, Chrome and Safari keep trying and Firefox closes the stream. If the browser is online but can't reach the
  server, the stream still closes. A `fetch` still reports a broken response. Your app needs no new build.
- A form to another site opens in a new tab with its fields when somebody sends it, as with `target="_blank"`, and your
  app stays as it is. Before, one with no `target` wasn't sent in Alto, and in Chrome the app was gone. One with
  `target="_top"` was sent only in Safari. In Alto, a page that a script sends to another site (`location.href = …`)
  stays too, in every browser with `window.navigation`: the address opens by the rules of `alto.openExternal`, which ask
  for a press, or the app's log says why it didn't. A form that a script sends there with `form.submit()` needs a
  `target="_blank"` of its own. A form to one of the app's own pages with `target="_top"` or `_parent` opens in the app's
  frame, as such a link does. A form your app handles itself stays its own. This holds for every app, whatever version it
  is built with, and needs no new build.
- Cookies that an app sets on its page (`document.cookie`, and so js-cookie, universal-cookie, Paraglide or a consent
  banner) are kept in Alto and on a site that embeds it, as on the app's own site: in Chrome, Firefox and Safari 26.2 or
  newer. Before, Chrome and Safari dropped nearly all of them without an error, and Firefox those with `SameSite=Lax` or
  `Strict`: a sign-in was forgotten, a language never changed, a banner asked again on each page. Chrome keeps about 10 KB
  of them for an app, and drops the oldest first. Your app's server still gets none. `cookieStore.set()` is as before:
  browsers refuse or drop most of what it sets there, so use `document.cookie`. This holds for every app, whatever version
  it is built with, and needs no new build.
- On the web, Alto now asks the browser to open links to other programs (`vscode:`, `slack:`, `sms:`, `webcal:`) in a
  new tab, as it did for `mailto:` and `tel:`. Your app stays and the browser decides whether to pass the address to an
  installed program. Before, in Chrome the app was gone, and in Firefox and Safari nothing happened. A script that goes
  to such an address (`location.href = "mailto:…"`, `window.open(…, "_self")`) does the same after a press in browsers
  with `window.navigation` except Firefox. In Firefox the script opens nothing, so use a link. Without a press nothing
  opens, and the app stays.
  Apart from web links, Alto for Mac asks the system to open only `mailto:` and `tel:` links. The iPhone app and the
  local Mac preview allow only `mailto:`, `tel:`, `sms:`, `facetime:` and `maps:`. All three ignore `vscode:`, `slack:`
  and `webcal:`.
  On the web, a `blob:` address that a script goes to opens in a new tab, where the browser
  saves or shows the file, and so does a link to one without `download` in Chrome and Firefox. On a site that embeds your
  app, only a link to another program changes, and only in Chrome: the app stays there too, whatever the site's
  `frame-src` names. A link your app handles itself stays its own. This holds for every app, whatever version it is built
  with, and needs no new build.
- An app that deletes every IndexedDB database it finds, as a "Reset everything" button often does, keeps its files and
  reloads on the page it is on, as on its own site. Before, `indexedDB.databases()` also named one of Alto's,
  `appos-sandbox`, which holds the files of an app that isn't signed. With it gone, a `fetch` or `import()` of the app's
  own files got a 404, and the reload ended on the start page. Now the list has only your app's databases, on its
  companion pages too. In a web worker it still names Alto's: don't delete that one. This holds for every app, whatever
  version it is built with, and needs no new build.

## 0.0.19

- `@alto-os/sdk/statewire`: without a WebSocket, a command over 1 MB is saved, up to 8 MB. Before, the page sent it again
  and again, held back every command after it, and a reload lost them all. Your app's page and backend both need a new
  build; with an older backend such a command still isn't saved.
- A page with a part of `min-height: 100vh` whose contents come and go grows its frame half as much. It still grows a
  little at each change: let the body fit its contents.

## 0.0.18

What changes:

1. Experimental: list an app's screens in the Vite config, `alto({ screens })`, each with the type of data it shows or a
   schema of its own. Alto doesn't open screens from other apps yet; a site can hand your app data today.
2. Experimental: `alto.onData(fn)` gives the app the JSON that the page embedding it supplies, and `alto.answer(data)`
   sends JSON back. A site needs `@alto-os/shell` 0.0.15 for this.
3. In Safari, a closed page no longer stays in memory because of a call it made through the SDK. Build your app again.
4. In Firefox, companion pages open every time. This needs no new build.
5. If your app uses `@alto-os/sdk/statewire`, update `statewire` to 0.38.11 together with the SDK.

Everything that changed:

- Experimental. `alto({ screens })` in the Vite config builds pages for `candidate`, `calendar-invite` and `mail`.
  A screen can `view` (the default), `edit` or, for types with an answer, `respond`. Use `alto.onData<"mail">` to
  type the page’s input. For custom data, the plugin bundles input and optional output as JSON Schema.
- Experimental, not available yet. `alto.embedData` shows JSON in the app a person chooses for its type and action. Alto
  doesn't open such screens for anybody today, so a call shows nothing.
- Experimental. `alto.answer(data)` sends up to 64 KB of JSON to the page embedding the app after a click, tap or key.
  Each answer replaces the last.
- Experimental. `alto.onData(fn)` gives the app the JSON the page embedding it supplies, now and each time it changes.
- `fileEvents` clears out old events once in a hundred, not at every event: a command that raises many takes about half as
  many SQLite statements. A file now keeps up to about 1,100 of each event instead of 1,000.
- `statewireFile` leaves it to Statewire to let a page go that is far behind: update `statewire` to 0.38.11 together with
  the SDK. Such a page now hears what became of up to 4,096 changes it made meanwhile, not only of the newest 256.
- With that Statewire, an agent's first `wait_for_events` returns at once with a cursor to wait from, so nothing between its
  read and its first wait is missed. Its own changes are left out, or marked `maybeYours` where its client keeps no session.
- `alto.github.permission` and `env.alto.github.permission` throw when GitHub's rate limit was reached. Before, a limit
  that GitHub answered with a 403 came back as `null`, as if the person had no access to the repository.
- In Firefox, a page listed in `alto.companion` opens every time. Before, it opened only the first time: from then on
  its frame showed "This file could not be saved", because Alto mistook the page's request for a download's. For the
  same reason, removing such an app took ten seconds and left behind what its companion page had stored, and an app
  that deletes all its IndexedDB databases and reloads showed that text for good. Now removing an app takes its
  companion page's data too, and an app that deleted its databases starts again, as in Chrome and Safari. Firefox's
  network log lists these pages with a 404, and they open all the same. This holds for every app, whatever version it
  is built with, and needs no new build.
- In a private Safari window, an app opens however often it was closed. Before, an app that was closed for some seconds
  opened again the first time, but the second time Alto, or the site that embeds it, said that this browser window isn't
  keeping the app's files. This holds for every app, whatever version it is built with, and needs no new build.
- The height that a page reports, for its slot in `alto.embed` and for a site's `onHeight`, has the margin of its last
  element in it. Before, a page that ends in a paragraph, a heading or a list got a frame too short by that margin, and
  scrolled in it. A page reports its initial height even when its only element is as tall as the frame. It skips
  changes that just follow the frame's height, so a header above a section with `min-height: 100vh` no longer makes
  the frame grow by itself without end. Such a page still makes its frame taller each time its contents change: let the
  body fit its contents instead. When contents grow just as the frame does, their height follows once it's quiet for
  0.1 seconds. This takes a new build of the app.
- In Safari, a page no longer stays in memory after its frame is gone because of a call it made through the SDK. Before,
  one that gave a backend call some kinds of `AbortSignal` (`AbortSignal.any`, a `Request`'s), or used
  `LanguageModel`, could stay there whole after it was closed, reloaded or replaced by a newer build. For this,
  build your app again. Calls your app makes with the browser's own `fetch` are not covered: Safari still keeps a page
  that gives such a signal to one.
- `alto.delayShow()`, called as the app's script starts, also holds back an app with words in its HTML. In Chrome and
  Firefox such an app was often shown while it still said "Loading…". There, an app is now shown once all its module and
  `defer` scripts have run, or a second after its first paint if they take longer, whether it calls this or not. A call
  after that is too late, as before. In every app, without a new build.

## 0.0.17

What changes:

1. Next.js: `next build` and `alto-sdk pack` name more of what an app leaves out or keeps as built: pages with timed
   revalidation or server actions, `redirects`, cookies in workspace helpers, a site built for a sub-path.
2. Statewire: a page that was more than 30 seconds behind its file hears what became of its newest 256 changes. For this,
   build your app again.
3. `alto.agents.canStart()` says whether the person can start an agent. Experimental.

Everything that changed:

- `onWebhook(request)`: a delivery through the webhook relay to a personal host keeps the query the sender used, as one
  to a file in the Alto cloud already does. The host kit's `RelayDelivery` has it as `search` ('' or `?…`), for the host
  to put on the URL of the request it hands to `onWebhook`. Deliveries that were waiting before have `''`.
- `statewireFile`: a page that was more than 30 seconds behind its file hears what became of the newest 256
  changes it made meanwhile. Before, all but the last could come back as failed ("command result expired"), though the
  file had them. Older ones still do.
- `withAlto` now warns about time-based revalidation on App Router and Pages Router pages, including the default
  interval from `"use cache"`. It lists timed route handlers served as bundle files separately. These pages and
  responses stay as built until the next app update. Metadata files such as `/sitemap.xml` get their own warning,
  without the suggestion to make the route dynamic.
- `alto.agents.canStart()`, experimental: whether the person has a host that runs agents, or may connect one, so an app can
  leave out its button for `alto.agents.start` where Alto's sheet would have nothing to pick. It never asks the person
  anything: until they allowed the app agent sessions it is `undefined`.
- In the Alto cloud, a file is woken about six times an hour while a WebSocket stays open to it for longer than a page's
  does: a command line's or an agent's.
- In the Alto cloud, a backend that nobody uses stops, its `setTimeout` and `setInterval` timers with it, after about ten
  to twenty minutes at the latest. A timer kept it running until the next deploy. An open connection is use. Work given
  to `ctx.waitUntil()` has half an hour, and so has an answer of `fetch` whose `content-length` is over 1 MB, or
  one without that header that isn't JSON (such as `new Response("ok")`): Alto can't see when it has been sent. For later
  work, use `schedule()`.
- `withAlto` now warns about cookies in workspace helpers that a route bundles from outside the app folder.
  The build can also warn about a string like `"request.cookies"` in a file that imports `next/server`.
- `withAlto`: `next build` now also names pages with a part that waits for the request (`cacheComponents`), pages with
  server actions, and `redirects`, `rewrites` and `headers` in `next.config`, and says what to do instead. Before, it
  said nothing about them, and you saw it only in the installed app: a "Loading…" that stays, a button that ends in an
  error, a link that opens the start page. With `cacheComponents`, a page Next built nothing of is now named as a
  dynamic page. A `basePath`, which leaves no page at `/`, still stops the build, but the error now names it. Before, it
  was `An app needs an index.html at its root`. The bundles themselves don't change.
- `alto-sdk pack` and `pack()` stop for a site built for a sub-path, such as `/repo/` on GitHub Pages: they name the
  path that `index.html` loads, and say to build the site with `/` as its base path. `withAlto` does the same for an
  `assetPrefix` such as `/cdn`. Any other script or stylesheet that a page loads and the bundle doesn't have is a note,
  and the pack goes on: one whose name has another case, one in `node_modules`, or the tag of Vercel's analytics.
  Before, nothing was said, and the app could open as a blank page. A page's `<base href>` now counts, also for the
  files that the pack left out. The pack reads HTML character references in script and stylesheet paths once,
  so `src="/R&amp;D/a.js"` finds `/R&D/a.js` in the bundle.
- `alto.experimental.assistant` (experimental: it may change or go at any time): a tool says what it `writes` in the file,
  `onReady(fn)` tells whether the person's assistant works there, and `open({ toggle: true })` closes the panel again. So far
  Alto passes on only what its own apps offer.
- A page whose sign-in ended connects again as soon as the person is signed in once more, also when they did that in
  another tab: what `cloudTransport` still holds goes then, with no press on Try again, and the SDK's sign-in sheet closes
  by itself.

## 0.0.16

What changes:

1. Next.js: `NextRequest` and `NextResponse` work in route handlers as in Next, `forbidden()` and `unauthorized()` answer,
   and a `<Link>` to a file or a feed opens it. Client-side navigation always reads the app's pages from the app's own
   address. For all of this, build your app again.
2. Vite: HTML pages copied from `public/` can call the app's server. Build your app again for this too.
3. In every app, without a new build: `/about` opens `about.html`, an app that unregisters service workers or clears its
   caches keeps working, and deleting a file on this device leaves the data of the app's other files.

Everything that changed:

- `withAlto`: a route handler can use `NextRequest` and `NextResponse` from `next/server` as in Next:
  `request.nextUrl.clone()`, all of `request.cookies`, and `cookies` on an answer, also on one from
  `NextResponse.json()` or `NextResponse.redirect()`. Before, `clone()` and an answer's `cookies.set()` ended in a 500,
  a change to `request.nextUrl` itself was lost, and `NextResponse.redirect()` left out the headers you gave it. As in
  Next, it now throws for an address that isn't absolute (write `new URL("/path", request.url)`) or a status that isn't
  a redirect's. An app also builds when it imports `connection`, `URLPattern`, `userAgent` or `userAgentFromString` from
  there. Before, `next build` ended with `No matching export`, and so the site's own build failed too. The last two
  bring the parser of the app's own Next, 18 KB, only where they are imported or a package `require()`s `next/server`.
  A cookie that a route sets still isn't kept, and an app's requests carry none. The build now warns about
  `request.cookies` and `response.cookies` from `next/server` as it does for `cookies()` from `next/headers`.
  The warning names each route or helper file once, even when it imports `NextRequest` only as a type.
  It now catches cookie use after a quote in a regular expression or template and in routes and helpers under
  folders named `public`, `build`, `dist` or `out`.
- A page that a build wrote as `about.html` opens at `/about`, and `items/1.html` at `/items/1`, as on static hosts and
  in `vite preview`. SvelteKit's `adapter-static`, Next's `output: "export"`, Astro with `build.format: "file"` and
  VitePress with `cleanUrls` write pages that way. Before, a plain link to `/about`, a reload there, and a tab or a link
  that opens the app there showed the start page, and a `fetch` of it, as Astro's client router, Turbo and htmx make on
  a click, got a 404. A file at the address itself still comes first, and for a `fetch` so does a route of the app's
  server. An address without such a file opens the start page as before, so client-side routes survive a reload. If your
  start page draws `/about` itself and the app has an `about.html` too, a reload there now shows that file. This holds
  for every app, whatever version it is built with, and needs no new build.
- `alto({ server })`: HTML pages copied from `public/` can call the app's server as soon as they load, just like
  `index.html`. Before, a request from one of those pages waited a minute and ended in a 504. Rebuild the app with
  this version to pick up the fix.
- `alto({ server })` and `withAlto` leave HTML fragments in `public/` unchanged. The root `index.html` always gets the
  page script. Other pages start with `<!doctype html>`, `<!doctypehtml>`, `<html>` or `<head>`. Vite entries that start
  with `<!doctypehtml>` now stay in standards mode and get the page script even without `<html>` or `<head>`. Loading
  the script twice now runs the server only once per request. Rebuild the app to pick up these fixes.
- `withAlto` now honors `experimental.authInterrupts` in `next.config`. With it enabled, a route handler answers 403
  when it calls `forbidden()` from `next/navigation` and 401 when it calls `unauthorized()`. Before, both calls led to
  a 500. Rebuild the app to pick up the fix.
- An app that clears its caches at startup can reopen offline after its service worker restarts, even when it needs
  the boot page. App pages, their own frames and companion pages can't read or delete Alto's caches for checked
  files and scripts, the boot page and fonts, the companion page and metadata. No rebuild is needed.
- An app that unregisters service workers as it starts no longer removes Alto's own, which serves the app. Many an app
  has such a line from the time when it had one itself: each app made with Create React App from 2018 to 2020 calls
  `serviceWorker.unregister()`, and others go through `navigator.serviceWorker.getRegistrations()`. Before, a
  `location.reload()` and a link to another of the app's pages led back to its start page, its own page in an `<iframe>`
  stayed empty, a link with `download` saved nothing in Firefox and Safari, and the app didn't open offline. One that
  then reloads restarted over and over. Now `getRegistrations()` and `getRegistration()` find nothing, as on the app's
  own site, and `unregister()` on the registration from `ready` changes nothing and answers `false`. An app that reloads
  whatever it answers still restarts over and over: reload only if it answers `true`. This also covers pages listed in
  `alto.companion`. It holds for every app, whatever version it is built with.
- Deleting a file that is only on this device no longer takes what your app keeps here for its other files. Before, when
  no other file was only on this device, Alto erased everything the app had stored here (`localStorage`, IndexedDB,
  caches), also for its files on a host, and an open one went blank. With `alto.movesIn`, that included what your app
  hadn't moved into a file's LiveWorker yet. Now Alto erases it all only when the app has no other file here. Otherwise
  your app gets the deleted file's id in `alto.onLiveFileRemoved` at its next launch, as it already did when another
  file was only on this device, and deletes that file's data itself. Without that callback the data stays until the app
  is removed, or until its last file here is deleted and was only on this device too. This holds for every app, whatever
  version it is built with, and needs no new build.
- `liveWorker.oauth`: the first `signIn()` after the person signed out of Alto and in again takes them to the provider.
  Before, for somebody who had signed in to a provider in the last two weeks, in any app, the tab left and came straight
  back: the `status` was still `"signed-out"`, with no `error` to say why, and only the next `signIn()` got there. This
  holds for every app, whatever version it is built with, and needs no new build.
- An agent can connect to a file at its `alto-os.com` address, the one that "Copy file address" in Library gives, with
  `/mcp` after it. Before, a client built on the MCP TypeScript SDK stopped before the sign-in, saying
  `Protected resource … does not match expected …`, and only the file's older address worked, the one at
  `appos.assistant-ui.workers.dev`. This holds for every app, whatever version it is built with, and needs no new build.
- `alto.files.restore(key)` (the Files app and Library) answers the name the file has now, which is suffixed if another
  file took its own. An older Alto doesn't say.
- `withAlto`: a `<Link>`, `router.push()` or `router.replace()` to a file in `public/`, or to a feed that a route
  handler made at build time, opens that file. Before, it opened the app's start page, at an address that ended in
  `.rsc` (`/feed.xml.rsc`). A link to a page that isn't in the build, such as a slug that `generateStaticParams` left
  out, still opens the start page, now at the link's own address. A link from the App Router to a page in `pages/` no
  longer logs `Failed to fetch RSC payload`. This takes a new build of the app with this version.
- `withAlto`: a client-side navigation or prefetch reads its page from the app's own address, whatever the link's path
  looks like. This takes a new build of the app with this version.

## 0.0.15

What changes:

1. Next.js route handlers do more of what they do in Next. `next/headers` and `next/cache` work, `redirect()` and
   `notFound()` answer, and work given to `after()` runs to its end in the Alto cloud. A handler that imports `next/og`
   still stops the build, which now says why and what to do. For all of this, build your app again.
2. In a Vite app with a server and several pages, every page that Vite builds can call the server. So can a page that
   the app shows in a frame of its own, in Next.js apps as well. Build your app again for this too.
3. In Firefox, files and answers that take longer than a minute arrive, in every app and without a new build.

Everything that changed:

- `withAlto`: a route handler that calls `redirect()`, `permanentRedirect()` or `notFound()` from `next/navigation`
  answers as in Next: 307 or 308 with the address you gave, or 404 without a body. It answered 500, and the app's log
  had `NEXT_REDIRECT` or `NEXT_HTTP_ERROR_FALLBACK;404`. The same goes for a redirect that Next makes at build time
  (`dynamic = "force-static"`, or generated params). After a form's POST the redirect is a 303, as in Next: the browser
  opens the address and doesn't post the form there too.
- `withAlto`: an app builds when a route handler, or a package it uses, imports from `next/cache`. Before, `next build`
  ended with `Could not resolve "node:stream"`, and so the site's own build failed too. Next caches nothing in Alto: a
  page stays as it was built until the app's next update, and a handler runs for every request. So `revalidatePath` and
  `revalidateTag` do nothing, and the build names the files that import them. A function given to `unstable_cache` or
  marked `"use cache"` runs each time. `updateTag` and `refresh` throw in a route handler, as in Next.
- `withAlto`: `headers()` and `cookies()` from `next/headers` work in a route handler and read the request being
  answered. Before, they answered 500, and the log said `cookies was called outside a request scope`. `cookies()` is
  always empty, and a cookie set there lasts for that request only: Alto sends an app's server no cookies and keeps none
  from it. The build names the files that import it. `draftMode()` is never on. In the Alto cloud each request has its
  own context, as in Next. A page has none, so where the handlers run in the page (a site's embed, a tab of its own)
  they answer one at a time once one imports `next/headers`: each waits until the one before it has returned its
  Response. There, call both before the handler returns: later, in a stream or in `after()`, they throw, or read the
  request of a handler that runs at that moment. Don't call them in a stream's `pull()` or `cancel()`, in the cloud
  either: those run for the stream's reader, without the request, and they throw. Read them in the handler and use the
  values in the stream. An app that doesn't import `next/headers` runs as before.
- `withAlto`: in the Alto cloud, work given to `after()` from `next/server` runs to its end, also when the handler
  answers with a stream, redirects or throws. Before, what was still waiting when the response ended was dropped, with
  no error. The cloud gives it up to 30 seconds after the response is over. A function now starts there once the
  response is over, as in Next, so it can read what the handler or its stream set. It started at once before, and still
  does when `after()` is called later than the handler (in its stream, or in other `after()` work) and in a page (a site's
  embed, a tab of its own). In a page the work runs while that page is open. In the cloud, an answer
  whose handler gives `after()` a function has a `Content-Length` only if the handler set one. The function then starts
  as soon as the handler has returned.
- `withAlto`: a route handler that imports `next/og` stops the build with the route, the file and what to do: have Next
  make the picture at build time, with an `opengraph-image` file or `dynamic = "force-static"`. Before, the build ended
  with `Could not resolve "node:stream"`. Any other `next/*` module that a handler imports, but `next/server`,
  `next/headers`, `next/cache` and `next/navigation`, is named by the build with its routes: it is Next's own code,
  untried in Alto's route handlers.
- `alto({ server })`: in an app of several pages, each page that Vite builds can call the app's server as `index.html`
  does. Before, on any other page a request to one of the server's routes waited a minute and ended in a 504. This takes
  a new build of the app with this version. In 0.0.15 this excluded HTML files copied from `public/`.
- `withAlto` and `alto({ server })`: a page of the app that another of its pages shows in a frame (a live preview, a
  print view) can call the app's routes and the AI gateway's address, as it can on its own. The page around it answers
  as it does its own calls: in Alto with the app's server in the cloud, elsewhere with the module in that page. Before,
  each call to a route ended after 40 seconds in `503 cloud-unavailable`, also on a site that embeds the app, and a call
  to the gateway got no answer at all. This takes a new build of the app with this version.
- In Firefox, what takes longer than a minute to load now arrives: the scripts that a page or a web worker starts with,
  a file of the app's bundle (a model, a WebAssembly build, a video) that one of them reads or a link with `download`
  saves, and the rest of a big bundle after its first open, which is then kept for use offline. For an app from a web
  address, so does an answer that its server takes longer than a minute to begin or 30 seconds to send. So does a call
  to the AI gateway's address from an app without a server. Firefox stopped Alto's service worker in the middle. What
  had arrived of a bundle's file was lost, so on a slow line it never came, however often the person tried. A link with
  `download` whose route redirects to another origin, which 0.0.14 still names as failing, now saves such a file too.
  This also covers pages listed in `alto.companion` and the files they load, including their startup scripts. It holds
  for every app, whatever version it is built with.
- `cloudTransport`: an open page now sends its small ping every 10 seconds also while changes keep coming in from
  others, not only while its file is quiet. A page that only watches a busy file is so told apart from one that is gone.
  Nothing for you to change.
- `cloudTransport`: on a draft made without an account, the retrying connection has `code: "guest-pages"` while the draft
  has all the pages it takes, and a page whose place a newer one took stops with `code: "guest-displaced"`.

## 0.0.14

What changes:

1. A pack may hold fewer files than with 0.0.13. `alto-sdk pack`, `pack()` and `alto()` now leave out what git ignores in
   every folder they pack, with or without a `package.json`: by the folder's own `.gitignore` files, by those above it
   up to the repository's top, by `.git/info/exclude` and by your own ignore file. In a build's output (a
   folder that a rule above names, such as `dist` or `dist/*`, or one that a build packs itself) the rules above it
   don't count; its own `.gitignore` files and the rules on keys and secrets do. More names that say keys
   or secrets stay out whatever a `.gitignore` says, and so does a file that holds a private key. A folder called
   `secrets` or `credentials` stays out whole from every folder you name yourself, a `dist` too; an output that
   `alto()` or `withAlto` packs keeps it. The pack says what it left out, by name: read that once after
   you update, and look at what a bundle you packed before holds.
2. A pack can stop where it went through before: when a page's script or stylesheet tag loads a file that was left
   out, when a rule leaves out `index.html`, and when a `.gitignore` has a line with a bracket git can't read. Each
   names the file or the rule's line.
3. `pack()` prints nothing about what it left out: it returns those sentences as `notes`. Print them where you call it.
4. Closing a tab: an app that is still saving after about a second now counts as "not now", so the person is asked.
5. In Alto, a page that goes away by itself (a link to the app's next page, `location.href`, `location.reload()`) now
   lets the microphone go and stops its AI calls.
6. `alto.experimental.hosts` is out of the types.

Everything that changed:

- In Alto, a page that goes away by itself (a link to the app's next page, `location.href`, `location.reload()`) lets the
  microphone go and stops its AI calls. Before, `alto.voice.transcribe` went on listening until the app restarted or its
  tab was closed, as no page was left to call its `stop()`, and a model's answer ran to its end. This holds for every
  app, whatever version it is built with.
- The same when the page gives way to a document that is no page of the app's: its own PDF, picture or text file, or an
  address the frame doesn't load, about ten seconds after that loaded. A page that starts listening or a call before its `load` event keeps it. This holds
  for every app, whatever version it is built with.
- `withAlto` and `alto({ server })`: in Firefox, an answer that a route streams for longer than 30 seconds arrives
  whole. If the page made no other request meanwhile, Firefox stopped Alto's service worker, and the reader got a normal
  end in the middle of the answer, with no error: a model's answer broke off mid-sentence. Calls to the AI gateway's
  address broke off the same way. An answer that takes longer than a minute to begin now arrives in Firefox too, for the
  page's own request and for a link with `download`. Such a link still fails there if its route redirects to another
  origin, the file takes longer than about a minute and the page makes no other request. This holds for every app,
  whatever version it is built with.
- In Firefox, `fetch` with `keepalive: true` to the app's own address, a route or a file of its bundle, is answered as
  in other browsers. It ended in a 404: a route of the app that takes Sentry's reports (`tunnel`) or PostHog's events
  (`api_host`) missed those from Firefox, and a save that an app sent so as its tab was hidden was lost. A call made
  just as the page leaves can still be lost there. This holds for every app, whatever version it is built with.
- In Safari, a file that an app saves (a link with `download`) is no longer lost now and then. Such a download could
  fail, more often the longer the person took to say where to save the file. This holds for every app, whatever version
  it is built with.
- `cloudTransport`: while a draft made without an account has to wait, the retrying connection has `code:
  "guest-fast"`, so a page can say that and not "Offline".
- `alto.experimental.hosts` is out of the types: it is private to Alto's own Chat, and any other app is refused.
- `alto-sdk pack`, `pack()` and `alto()` warn when a script of the page starts by importing a package by name
  (`@alto-os/sdk`, say) and the page has no import map: no browser can load that script. The app packed without a word,
  and the script never ran.
- `alto-sdk pack` and `pack()` skip a byte order mark at the start of a `.gitignore`, as git does. Windows PowerShell 5
  and older Notepad write one when they save a file as UTF-8. Before, a rule on the file's first line was lost, and
  what it ignores was in the bundle, which everybody who opens the app can read.
- `alto-sdk pack` and `pack()` read brackets in a `.gitignore` as git does: a named class such as `[[:digit:]]`, a `]`
  first in a bracket (`z[]].txt`), and a range that runs backwards (`foo-[9-0].txt`), which stopped the pack with an
  error. A run of more than two stars is read as `**`. Git minds the case of a rule on Linux and not on a Mac or on
  Windows, so a file stays out when either reading ignores it: `BUILD/` leaves out `build/`, and a `!` rule brings a
  file back only when it matches the name's case. A line with a bracket that never closes, or with a `[:name:]` git
  doesn't know, stops the pack with its line number: git ignores nothing by such a line. Look at what a bundle packed
  before holds if your `.gitignore` has such rules.
- `alto-sdk pack`, `pack()` and `alto()` leave out more of what a name says holds keys or secrets, whatever a `.gitignore` says: a private key
  (`*.p8` too), a password store or list (`*.kdbx`, `htpasswd`), an environment file (`env.local`, `*.env`), a file
  or a folder named for secrets or credentials (`secrets.yaml`, `credentials`, `*.secrets.json`), a cloud account's or
  a service account's keys (`accessKeys.csv`, `rootkey.csv`, `serviceAccountKey.json`, `*-firebase-adminsdk-*.json`,
  `client_secret_*.json`), `kubeconfig`, `*.tfstate`, `*.tfvars`, and a copy of any of them (`.bak`, `.old`, `.orig`).
  A file that holds a private key stays out whatever its name: a net, not a promise. A folder called `secrets` or
  `credentials` stays out whole from every folder you name yourself, a `dist` too: rename it if the app needs it. In
  an output that its own build packs (`alto()`, `withAlto`) or that `alto` finds, its name doesn't count, and a line
  says that it went in. A file whose name may say a secret and
  that an app may ship on purpose goes in and is named: `token.json`, `auth.json`, `*.asc`, `*.gpg`, `*.sqlite`,
  `*.db`, `*.sql`, `*.ovpn`, `wp-config.php` and a few more.
- What git ignores stays out of every folder they pack, with or without a `package.json`: by the folder's own
  `.gitignore` files, by those above it up to the repository's top, by `.git/info/exclude` and by your own ignore
  file. Outside a git repository only the `.gitignore` files inside the folder count. Where a rule above names the
  folder you pack or its contents (`dist`, `dist/*`), it is a build's output: the rules above it don't count inside
  it, and a line names what they would have left out and that went in, for a build's own pack too. Where a rule above ignores a folder it is in, or everything
  (`*`), only that rule doesn't count, and a line names it. A `.gitignore` of nothing but `*` in the folder itself,
  as a build writes one, doesn't count either. An `index.html` that a rule leaves out stops the pack, with the rule's
  file and line.
- They say what they left out: by name, up to five and then how many more.
  `pack()` returns those sentences as `notes` (`PackResult`) and prints none of them itself; when it stops, its
  error has them as `notes`; `alto-sdk pack` and the
  builds print them.
  The pack fails when a page's script or stylesheet tag loads a file that was left out, since that page would
  break; for a picture or any other file a tag loads it says so and packs.
- Closing a tab: an app that is still saving after about a second counts as "not now", so the person is asked. Before,
  the tab closed. This holds for every app, whatever version it is built with.

## 0.0.13

What breaks:

1. Update `statewire` to 0.38.7 together with the SDK. Older versions no longer fit.
2. Changes made while a page is disconnected no longer fail. They wait and are sent once it is connected again, so tell
   people on the page that they are disconnected. To turn this off, pass `keepCommandsOnStop: false` to `cloudTransport`.
3. `alto.shareFile()` takes no argument and makes no new links. Use `alto.share()`.
4. TypeScript may ask for small changes: `alto.checkForUpdate()` now has a fixed list of answers. Agent sessions that no
   host lists are now "starting" or "offline", not "idle".
5. Packing now stops if the manifest names a backend file that isn't in the bundle. Before, the deploy failed instead.

Everything that changed:

- `alto.onRestart`: Alto now also asks before the person closes the app's tab. With `false`, it asks them whether to
  close anyway; with `true`, or no answer within about a second, the tab closes as before, unless Alto itself sees
  something the page hasn't sent yet. Nothing to change in an app.
- `alto.experimental.site()`: what the website that embeds the app offers it (`services.unstable_tools` of
  `@alto-os/shell` 0.0.12). `tools()` lists it and `call(name, input)` calls one. In Alto, in a tab of its own and on a site
  that offers nothing, the list is empty and a call rejects with `"not-offered"`. Experimental: it may change or go.
- Experimental: `fileEvents().emit(name, data, by, next)` (`@alto-os/sdk/statewire`): `next: { tool, args }` names the file's own tool that
  reads what the event is about. An agent on a host hears an event as one line without the app's words; with `next` the
  line comes with the command to run, for a tool named with one word such as `show`; `emit` warns in the log when a `next`
  may get none. An event's `_meta` now also outlasts a restart of the file.
- Breaking, types and answers that now say what Alto does:
  - `alto.shareFile()` takes no argument: Alto read none since it stopped making new links. An app that still passes
    one no longer compiles against this version; built with an older one, it is answered as before.
  - `alto.checkForUpdate()` answers one of its statuses by name, and with `"held"` the `hosts` the new build would reach.
  - `alto.files.rename()` and `alto.files.folders.create()`, `rename()` and `move()` always answer the name or the folder,
    or reject: an answer from Alto Cloud that names neither rejects with `"unreachable"`.
  - `LiveFile` has `unmade` (the file begins in the page and isn't made yet) and `guest` (a draft made without an account).
  - `alto.files.openInApp()` (the Files app and Library) answers a record, not nothing.
- `alto.agents`: a session (`AgentSession`) may say why its agent doesn't answer now, in `why` (experimental: it may
  change or go at any time): `"limit"`, its usage limit is used up until `until` (ISO 8601); `"asks"`, its start waits for
  the person's yes on its host; `"stopped"`. A session that none of the person's hosts lists is no longer `"idle"`: it is
  `"starting"` in its first minute and `"offline"` after, with `host` and `provider` `""`. `list()` and `watch()` give all
  of it, whatever version the app is built with.
- `alto.agents.watch()`: where Alto can't answer the watch (it is away, or can't read the sessions right now), the watch
  is asked for again by itself, after 1 s, then with growing pauses up to a minute, while anything listens. Before, it
  stayed silent until the page was loaded again.
- `alto.shareFile()` makes no new link any more, for anybody: it rejects with code `"no-new-links"` and a message the
  person can read. This holds for every app, whatever version it is built with. A file that already has such a link still
  answers it, and opening and editing by a link is as before. Share with `alto.share()`, which opens Alto's Share sheet.
- `alto.experimental.assistant` (experimental: it may change or go at any time): `offer({ tools, starters })` says what the
  person's assistant may use in the file the page shows, each tool with a name, a description, a JSON Schema and an
  `execute` that runs in the page, as the person. `open()` opens the assistant's panel at a press. Alto asks the person
  before a tool first runs in a file, and each time for one marked `outside: true` (it sends, publishes, or can't be taken
  back). So far only what Alto's own apps offer reaches the assistant: in any other app it does nothing yet.
- `"alto": { "templates": [{ "name", "path" }] }`: what a new file of the app can start from. Alto shows them in
  the Templates tab of the app's start page. A press makes a file and opens it at `path`, where the app fills it in.
- `alto.files.folders.delete`: a folder that isn't empty is no longer refused. Alto asks the person which of its files go
  to Trash with it, and moves the others to where the folder was. A no is a CloudError "cancelled".
- `alto.onRestart`: in a page with several listeners, a `false` (not now) counts though another one throws or takes too
  long to save. Before, it was lost, and Alto could restart the page over work the app had said isn't saved.
  Alto now says how long it waits for the answer, and the `false` goes out shortly before that: sign-out, which waits
  3 s, hears it too.
- `statewireFile`: a page that falls far behind its file loads the file afresh, by itself, instead of working through all it
  missed. What it hadn't sent yet goes out once it is back, each command once.
- `backend.fetch` and `liveWorker.fetch`: an answer without a body (204, 205, 304) arrives as one. For a person signed in to
  the Alto cloud it threw a TypeError.
- `alto.github.fetch` and `alto.connections.fetch("github", …)`: where GitHub takes only a GitHub App's own token, as at
  `/repos/{owner}/{repo}/installation`, its 401 arrives as any answer does, with its body, whatever version the app is
  built with. It rejected with `"reconnect"`, and the person was signed out of GitHub in every app.
- `alto.LanguageModel`: a tool call cut off at the output limit, before its input was complete, doesn't run any more. It ran
  with `{}` as its input. Now the model is told to send it again with less in it, and `stopWhen` finds it in `calls` with an
  `error`. The answer's other calls run as before.
- Install `statewire` 0.38.7 or a later 0.38 beside it. Before 0.38.2, sorting, reversing or moving objects in a host's state list could
  leave one there twice and lose another. An element of a list that has moved or gone can't be written to any more: read
  it again after changing the list. Pages and hosts on 0.38.1 and 0.38.3 work with each other.
- `cloudTransport`: what was sent before the connection stopped ("Disconnected") isn't given up any more. It goes out once
  connected again, each command once, and its promise stays open until then, so say on the page that it is disconnected.
  Turn it off with `keepCommandsOnStop: false` where a command sets a whole text that somebody else may have changed
  meanwhile. It needs `statewire` 0.38.7.
- `backend.fetch` and `liveWorker.fetch`: a call that changes something and starts as the page goes (`pagehide`) now
  outlives the page, so an app's last save there arrives: Safari cancelled it. Up to 64 KB in all; what is longer goes as before.
- `cloudTransport`: waiting commands over 1 MB together are sent in parts where there is no WebSocket. The host refused them.
- `alto()` and `withAlto`: a comment that names an Alto API is no call of it any more. The build added the API to the
  manifest's `alto.apis`, and people were asked for something the app doesn't use. An entry an earlier build told you to
  add for a comment alone can go.
- `alto-sdk pack`, `pack()` and the builds that pack refuse an app whose `alto.actors` or `alto.server` names a `main`
  that isn't in the bundle. It packed, and the deploy refused it.
- `withAlto`: a request whose path ends in a slash reaches a route handler with the params Next gives. `/api/a/b/` gave
  `[...slug]` an empty last segment (`["a", "b", ""]`), and a route with `dynamicParams = false` answered 404 for a path
  it had generated. If Next packed the answer as a file at `/st/a`, the sandbox also serves it at `/st/a/` after
  checking for `/st/a/index.html`. An `[[...slug]]` with nothing in it, as at `/docs/` or `/`, is left out of the params, as in Next.
  It was `[""]`.
- `withAlto` and `alto({ server })`: a route may take longer than a minute before it answers. After 60 s the page's
  request got a 504 ("Alto: the app's page did not answer."), though the handler ran on to its end: a model answer that
  isn't streamed, an export, an import, or a link with `download` to such a route. Now only the browser sets the limit
  for the page's own requests. In Firefox, either a page request or a link with `download` can fail after about a
  minute if the page makes no other request. Chrome allows five minutes for both. In every browser, Alto reports a
  failed download after five minutes without a reply from the service worker.
- `alto({ server })`: a server that imports React, or anything else that reads `process.env`, now also works where the
  app's page runs it: on a site that embeds the app, and in a tab of its own. Every route answered 502 there.
  `fetch(request, env)` gets an empty `env` on a page, so your answer for a missing setting is sent. It was `undefined`.
  In the built server `process.env.NODE_ENV` is now `"production"` even if your Vite config defines it differently.
  In the Alto cloud it was unset, and React ran its development build.
- `liveWorker.oauth` no longer reports `error: "scope"` when GitHub separates scopes with commas (`repo,gist`) or
  returns just `user` when you asked for both `user` and `user:email`. On GitHub, `repo` covers `public_repo` and
  `admin:enterprise` covers `manage_runners:enterprise`, `manage_billing:enterprise`, and `read:enterprise`.
  Alto also accepts Microsoft's `User.Read` for `user.read` and a refresh token for `offline_access`, and Google's URLs
  for `email` and `profile`. A scope the person didn't allow still ends in that error. This holds for every app,
  whatever version it is built with.
- Safari and Firefox no longer end what else an app has under way as it saves a file: a request, an upload, an answer
  that is still streaming, an `EventSource`, in Firefox a WebSocket too, and the page's own loading. The file now comes
  through a hidden frame of the app's origin. An app whose Content-Security-Policy refuses that frame (`frame-src 'none'`,
  or `default-src 'none'` without a `frame-src`) saves files as before, which still ends the rest: allow `'self'` in
  `frame-src`. This holds for every app, whatever version it is built with.
- `onWebhook(request)`: in the Alto cloud, `request.url` now has the query the sender used, such as a `?from=stripe` you
  add to the URL you hand out, or the `validationToken` by which Microsoft Graph checks it. It was dropped. A redirect
  the handler answers now goes to the sender as that status, without its `Location`. Alto followed it: the handler ran
  again, and the sender got that second answer. This holds for every app, whatever version it is built with.
- `cloudTransport`: when the owner takes the person off the file, the stopped connection has `code: "not-member"`, and that
  isn't sent as an error of the app's any more.
- `alto.experimental.hosts` is private to Alto's own Chat, for the agents on the person's hosts. Any other app is refused, so
  don't build on it: it may change or go at any time, without notice.
- `alto.files.folders` (the Files app and Library): `addToHome`, `rename`, `move` and `delete` answer. They did what they
  were asked and then rejected with `"timeout"`.

## 0.0.12

- `withAlto` and `alto({ server })`: inside Alto, a route that answers a redirect works, for the page's `fetch` and for a
  link with `download`. The page's request got a 502. An address on the route's own origin leads to the app's page origin.
  The page can read the address it ends at (`response.url`), as it already could in a site's embed: don't redirect to an
  address with a secret the page mustn't have, such as a one-time token.

Alto itself changed too, for every app, whatever version it is built with:

- A link with `download` to a file in your bundle saves that file in every browser. In Chrome and Safari it saved a page
  of Alto's under the file's name. A file that isn't there fails, and your app's log names its path.
- Safari and Firefox save the files your app makes itself, from `blob:` and `data:` links with `download`. Inside Alto
  they refused them. The browser's own "Save link as…" still can't save a file of your bundle in Chrome and Safari.
- In the Alto cloud a WebSocket to your backend ends with the token it was opened with, with close code `4401`: about
  every 10 minutes for a page, every hour for a command line or an agent. Connect again when a socket closes.
  `cloudTransport` does so by itself. An event stream of your own isn't ended for a page or a command line; an agent's
  ends with its token, as before.

## 0.0.11

- `alto-sdk pack` and `pack()` link the web app manifest in the bundle's `index.html` when the page doesn't: the default
  one, or your folder's own `manifest.webmanifest` or `manifest.json`. `alto sign` refused a bundle without that link.
  Your files stay as they are; the hash of such a bundle changes. A page saved as UTF-16 goes in as UTF-8.
- TypeScript knows a `LanguageModel`'s own events, in `addEventListener` and `removeEventListener`: `event.usage` of
  `"usage"` is a `LanguageModelCallUsage`, and `event.delta` of `"reasoning"` is a string. Any other event is a plain
  `Event`, as before.
- The README starts with an app you can run.

Alto itself changed too, for every app, whatever version it is built with:

- `alto.shareFile(data)` takes a sign-in to make a new link: signed out, it rejects with `"signed-out"`. Opening and
  editing by a link takes none, as before.

## 0.0.10

- `alto.files.links()` lists what the person can go to outside the app, to link to: other apps' files, their apps and
  their conversations in Chat, each with its `kind`, `name`, `app` and a `url` that opens it, never what is in it. Alto asks the person once per app, and a no rejects with CloudError `"denied"`.
  With `{ ask: false }` it rejects with `"not-asked"` rather than ask them now.
- `withAlto` and `alto({ server })`: signed out of Alto, a request to a route answers 401 `sign-in-required`, as the
  README says; it was a plain-text 502. While Alto can't reach the account it answers 503 `cloud-unavailable`, and the
  "Sign in to continue" sheet stays away. A `"no-broker"` CloudError has `status` 401 when nobody is signed in.
- A file's first call is about one round trip sooner: its token is asked for beside its info.
- A call whose build the cloud lost, and couldn't be sent again, rejects with the reason.
- A file deleted while it is open is no longer reported as an error.
- `alto.embed` and `alto.embedFile` tell Alto which part of the slot shows, where what it scrolls in cuts it off.
- A backend's bundle is minified whole, about a fifth smaller.

Alto itself changed too, for every app, whatever version it is built with:

- `alto.openExternal(url)` and `alto.install`: where Alto can't be sure that the press was in your app, it asks the person
  first. Safari and Firefox don't say where a press was, so it asks more often there. `openExternal` resolves whatever
  they say, and `install(bundle)` rejects with `"declined"` on a no. While Alto asks about a link, and for a minute after
  two noes in a row, another link it would have to ask about rejects with `"rate-limited"`: don't open that page yourself.
- A plain link (`<a href>`) to another site opens in a new tab, by the rules of `alto.openExternal`, and your app stays
  where it is. Before, it left the app's frame empty. A `mailto:` or `tel:` link goes to the person's own program. A click
  your app prevents stays its own.
- A link with a name or password in front of its host (`https://alto-os.com@example.com`) opens nowhere: `openExternal`
  rejects with `"bad-request"`, and a plain one is a warning in the app's log.
- `alto.onAssistantContext` names Home, a new tab, Explore and Agents too, never what is on them: `app` is then Alto
  (`did:web:alto-os.com`) and the page's name. It was `null`.
- A draft that runs starts again once the app that writes it is done, not at each `alto.drafts.write`: when it asks for the
  draft's `logs`, or has no answer of the model under way and wrote nothing for a second.
- `alto.agents.detach(id)` also closes the files the person opened in that session with this one.
- `alto.liveText()`'s `url` has no key in a page that is only shown (Home's widgets), so it opens nothing there.

## 0.0.9

- For every app, whatever version it is built with: a server's and a LiveWorker's requests no longer carry headers that
  say who or where the caller is (`cf-*`, `x-forwarded-*`, `x-real-ip` and the like). A page's, an agent's or a webhook
  sender's own headers, signatures among them, still arrive.
- An app with `"roles": ["store"]` can be the person's store, once they pick it in Alto's Settings: Alto opens it from Explore's
  places. It alone may call `alto.install(did)`, which asks the person to add that app, and `alto.onInstalled(dids, fn)`,
  which says which of the apps it names they have on this device. Any other app's `install(did)` rejects with CloudError
  `"not-store"`, and its `onInstalled` is never called.

## 0.0.8

- For every app, whatever version it is built with: when a server's or a LiveWorker's `fetch()` is redirected to another
  origin, only headers that can't carry a key go along (`accept`, `content-type`, `range` and the like; the README says
  which). Before, a key in a header Alto didn't know by name (`x-auth-token`, `apikey`) went to the other origin too.
- A LiveWorker class's `onTurnEnded({ session, turn, at, status })` runs each time the agent of a session this file started
  ends a turn: `status` is `"completed"`, `"failed"` or `"interrupted"`. Nothing the agent said comes along, and the same
  `turn` may come twice. It works in every app, whatever version it is built with.
- `onSessionEnded` and `onTurnEnded` of one agent session come in order. A handler that throws, or takes longer than 10
  seconds, gets the same event again with the file's next request or session event, a minute later at the earliest, five
  times at most. No timer brings it back. Before, a session's end came again without end. In
  every app, too.
- An `alto.agents` session's `state` can be `"offline"`: Alto hasn't reached the computer its agent runs on for half a
  minute. Before, it went on saying what the computer said last, such as `"working"`. Apps built with an older SDK
  hear it too, so one with a fixed list of states needs the new one.
- `alto.agents.start` takes `model` and `effort`, in the agent's own words ("opus", "high"). Alto's sheet shows them, and
  the person may change or clear them. Left out, the agent runs on its own choice, as before.
- `alto.agents.start({ provider: "codex" })` offers Codex first in Alto's sheet. Before, it rejected with `"unsupported"`, as
  `"antigravity"` still does. In every app, too, on a computer whose Alto or Agentbase is new enough: the sheet says so.
- `alto.install(bundle)`, for any app, opens the app in a tab at once on the person's press, not added, with a bar that says
  who handed it over and has Add. Without a press, Alto asks first, as before.

## 0.0.7

- An app with `"roles": ["assistant"]` and a home file can be the person's assistant, once they pick it in Alto's Settings:
  Alto shows it in a panel beside what they have open. While that is open, `alto.onAssistantContext(fn)` says which app and
  file are in front (`AssistantContext`), and `alto.onSelection` what is selected there. Anywhere else neither is called.
- For the person's assistant alone, for now: `alto.drafts` (`create`, `read`, `write`, `open`, `logs`, and the `alto.apis`
  entry `"drafts"`) makes apps for them. Alto keeps each draft on their device, runs it on an origin of its own and hands
  back what it logs; only they put a draft on Home. Any other app's call rejects with CloudError `"not-assistant"`.

## 0.0.6

- `alto.setSelection` takes `{ label, address?, lines?, text? }`. `label` is new and says what is selected in a few words
  ("3 shapes", "B2:D9"), so an app can say it for more than text. `address` is now a path in your app, starting with
  "/", and like `text` it may be left out: `alto.onSelection` can bring a selection with neither. An app built with an
  SDK from before this goes on working, and its selections get a label from Alto.
- Pictures sent through `alto.LanguageModel` work again. Alto refused them from Dec 12 to Dec 24, 2026. Apps built with an
  SDK from before this work again too, with no new build; this one sends a picture in the shape the AI SDK reads now.
- `withAlto` (Next.js) puts the manifest link where browsers and Alto look for it, also when a page has the text `<head>` in
  a comment, a script or a template.
- `alto.files.purge(key)` is gone. Only Alto's own file apps could call it. `alto.files.emptyTrash([file])` deletes the file it is
  given (an entry of `trash()`), and only while it is still in Trash as it was listed. An app built with an SDK from before
  this that calls `purge` gets CloudError `"unsupported"`, and nothing is deleted.
- For every app, whatever version it is built with: when a server's or a LiveWorker's `fetch()` is redirected to another
  origin, `cookie`, `proxy-authorization`, `x-api-key`, `x-goog-api-key` and `api-key` no longer go along, as
  `authorization` already didn't. An API that redirects between two addresses of its own (`https://example.com` to
  `https://www.example.com`) then answers as if there were no key: call the final address, or fetch with
  `redirect: "manual"` and send the key on yourself.

## 0.0.5

- In a LiveWorker, `env.alto.caller().client` (`{ name, unverified }`) names the program behind an agent's call, by the
  name it gave itself ("Claude"), and `@alto-os/sdk/statewire`'s `AltoClaims.client` carries it to an attach.
  `unverified`: nobody checked that name, so say so where it is shown, and show it to the file's owner and the agent's
  own person alone. Absent for the page, for Alto's own command line, and on a host from before this.

Also new since 0.0.3, and missing from the list 0.0.4 came with, for every app, whatever version it is built with:

- `liveWorker.oauth(client)` is refused with `"bad-client"` when the host of the client's authorize URL isn't in
  `alto.network`, as its token and revoke hosts already had to be: list it too. Google's sign-in page needs no entry of
  its own beside `oauth2.googleapis.com`.
- `alto.newLiveFile()` makes a blank draft at once for an app of files with no home file and no `alto.placement`
  `"server"`, when the file goes to the Alto cloud; otherwise the New dialog, as before. Alto asks for the draft's name
  and folder when the person saves it.

## 0.0.4

- `alto.onRestart(fn)`: Alto asks the app before it restarts its page by itself, for a new build or a move to a new
  address. `fn` can save first (up to 10 seconds) and answers `true` (all is saved, go ahead), `false` (not now: Alto
  keeps the page and asks again) or nothing (Alto goes by its own look, as for an app that never calls it). An Alto from
  before this never asks.
- `cloudTransport` goes over a WebSocket where the file's host takes one (the Alto cloud, with a backend built with this
  version), and over HTTP, as before, where it doesn't: altod, nomOS, an older backend, a network that blocks sockets.
  The page sees no difference: refusals in the host's words, the same sheets, commands kept through a restart and never
  run twice, view-only embeds. A command that calls `env.alto.connections` or `env.alto.files` as its person gets
  `"no-caller"` over a socket, as any WebSocket's messages do: make that a method and call it with `liveWorker.call()`.
- `statewireFile` keeps a client's row unless it says something new, so a page that only attaches again isn't a change to
  the file.
- `alto.files.list()`, `recent()` and opening an address reject with CloudError `"unreachable"` while Alto can't read the
  person's cloud files, rather than leave files out or say `"no-file"`.
- `alto.openExternal(url)` opens only from the person's tap, click or key press in the app: CloudError
  `"needs-user-gesture"` otherwise. Alto shows `alto.setBadge(count)` on the app's tab.
- `next/server`: a cookie's name is read as the browser sent it.
- `alto.agents.start({ provider })`: the agent to start, `"claude"`, `"codex"` or `"antigravity"`, which Alto's sheet
  offers first and the person may change there. One no Agentbase host runs yet (only Claude Code today) rejects with
  CloudError `"unsupported"` before the sheet, so the app can do without. Alto from before this ignores it and starts
  Claude Code.
- `liveWorker.connect(path)` signed out of the file's host shows Alto's sheet with Sign in, as `fetch` does.

Alto itself changed too, for every app, whatever version it is built with:

- A person's id (`env.alto.caller().user`, `/whoami`, a token's `sub`) is theirs in your app alone. Someone your app
  knew before Dec 23, 2026 keeps the id it knows. `name`, `image` and a file's address are missing until the person said
  yes to the app: they added it, joined or shared one of its files, or pressed in one shared with them.
- An app that a link brought waits for the person's first press in it before it makes a file, opens a dialog, shows
  another app, or calls a server whose build lists hosts (`alto.network`). The call then goes on by itself: show a
  loading state, not a timeout.
- `env.alto.notify`'s notices show, in Alto too, only once the person allows the app to send them.
- `liveWorker.oauth(client)` is refused with `"bad-client"` when the host of the client's authorize URL isn't in
  `alto.network`, as its token and revoke hosts already had to be: list it too. Google's sign-in page needs no entry of
  its own beside `oauth2.googleapis.com`.
- `alto.newLiveFile()` makes a blank draft at once for an app of files with no home file and no `alto.placement`
  `"server"`, when the file goes to the Alto cloud; otherwise the New dialog, as before. Alto asks for the draft's name
  and folder when the person saves it.

## 0.0.3

- A LiveWorker class's `onSessionEnded({ session, at })` runs when an agent session that had the file open ends, however
  it ends, with no caller (`session` as `alto.agents` names it). A throw runs it again before the file's next request.
- `alto.agents.watch(fn)` and `alto.agents.show(id)`: `fn` hears each session `list()` gives as it is now, then each
  one as its state changes, as its host says so (an ended one, or one this file was closed in, once more as
  `"ended"`); `show` opens a session's page in Agents, from the person's click in the app. Under `alto dev`, too.
- `alto.agents.attach(id?)` and `alto.agents.detach(id)`: this file into one of the person's live agent sessions (a
  session that has it open already joins at once; any other through Alto's picker, which shows the app none of the
  others) and out of one. An agent's channel now carries several files, so a session attached to a second file hears
  both. Under `alto dev`, `alto.agents` works on the one LiveWorker the page opened.
- New `alto.apis` entry `"agents"` and `alto.agents` (`start`, `list`, `end`, and the `AgentSession` type): agent
  sessions on the person's Agentbase hosts with the app's file open, which Alto asks for once per app and again in its
  own sheet at every start. In a LiveWorker, `env.alto.caller().session` (`{ id }`) names the session that relayed a
  call or event stream to the file's MCP server, and `@alto-os/sdk/statewire`'s `AltoClaims.session` carries it to
  command handlers. The build adds the entry when the app's code calls `alto.agents`.
- New `alto.apis` entry `"file-fetch"`: in the Alto cloud, `env.alto.files.fetch(fileId, path, init)` lets a
  LiveWorker call another file of its app as the person whose request it serves (README, "One file calling another").
  The build adds the entry when a built LiveWorker calls it. `LiveWorkerInfo.features` lists `"file-fetch"` where a
  file's host takes these calls.
- `alto.share()` with no id is the file the frame runs. For one still on the device (nobody signed in, or no host has
  it yet) Alto's Share sheet opens all the same, says it can't be shared yet, and signed out offers to sign in.
- The SDK's own sheets (Sign in to continue, an update to approve, an update that failed) are drawn as the kit's
  Confirm is: in the middle of the page, 20px corners, Geist at 500 for the question, pill buttons.
- Breaking: `alto.openShare(id)` is gone; use `alto.share(id)`, the same call.
- Breaking: `alto.setName(name)` is gone, with no replacement: the SDK's sheets name the app from its manifest (else
  its page's `<title>`). Drop the call.
- Breaking: `alto.dbat` is gone: `alto.dbat.token()` is `alto.backend.token()`, `alto.dbat.fetch(path, init)` is
  `alto.backend.fetch(path, init)` and `alto.dbat.connect(path, protocols)` is `alto.backend.connect(path, protocols)`.
- Breaking: the `BackendSocket` type is gone; use `WebSocket`, which `backend.connect` answers.
- Breaking: `alto.launchData()` is gone, with `#d=` file links; share a live file (`alto.shareFile` or `alto.share`)
  instead.

## 0.0.2

- Breaking: `appos()` (`./vite`) is `alto()` and `withAppOS` (`./next`) is `withAlto`, their options types
  `AltoPluginOptions` and `AltoNextOptions` (were `AppOSPluginOptions`, `AppOSNextOptions`), with no aliases.
- Speaks Alto's wire names: `alto:` messages, `x-alto-*` headers and `/__alto/` paths, replacing `appos:`,
  `x-appos-*` and `/__appos/`. Every app built before this (on 0.0.1 or on `@assistant-ui/appos`) and every host on 0.0.1 stops talking to
  current Alto; rebuild on 0.0.2. This supersedes 0.0.1's note that older builds still load. Salted app
  origins (and the browser storage on them) are unchanged.

## 0.0.1

- Renamed from `@assistant-ui/appos` (last 0.0.50), versions starting again at 0.0.1: `npm i @alto-os/sdk` and import
  from `@alto-os/sdk` (`/vite`, `/next`, `/pack`, `/statewire`). The API object is `alto`, the manifest member
  `"alto"`, the backend's `env.alto` and the command `alto-sdk`; the build tools are still `appos()` and `withAppOS`.
  Builds made before still load.

## 0.0.50

- `alto.files.delete(key)` asks the person first for the Files app too, as 0.0.49 did for an app's own files: one
  question, Alto's, wherever a file is deleted. Its `expect` and `at` options are gone (only the Files app could pass
  them); a no rejects with `CloudError` `"cancelled"`.

## 0.0.49

- `alto.files.delete(address)` on one of an app's own files: Alto asks the person first, in its own dialog, saying what
  Delete does to that file (to Trash, for good, or only off their list when it is someone else's). The app shows no
  question of its own; on a no it rejects with `CloudError` `"cancelled"`. The call waits for the person's answer,
  where it gave up after a minute.

## 0.0.48

- `pack()` hashes a file of any size whole, as one: a build with a file of 4 MiB or more is an Alto bundle like any
  other (no `/__alto/chunks/` tables), and Alto reads such a file whole. Alto no longer opens a `.swbn`.

## 0.0.47

- `alto()` lists in `alto.apis` only what the app's script modules call: a JSON, Markdown or CSS module the app
  imports (a transcript, a doc) that names an API no longer declares it, and neither does `@alto-os/host`'s
  code in a site that embeds apps.

## 0.0.46

- `alto.mcpListing` is what App info shows only for an app with no file on a host (or one that can't answer): with a
  file, App info asks its MCP server, as before 0.0.45. Packing checks the listing's shape, never that it matches the
  server, so write it from the server's `tools/list` and `events/list` answers in your build.

## 0.0.45

- `"alto": { "mcp": true, "mcpListing": "mcp.json" }`: a file in the bundle that lists the tools and events each
  file's MCP server offers, as its `tools/list` and `events/list` answer them (`{ "tools": [...], "events": [...] }`).
  Alto's App info shows them from it without starting a file. `pack()`, `alto()`, `withAlto` and `alto-sdk pack`
  refuse a listing that is missing, isn't JSON, or has a tool or event without a name, a name twice or a schema that
  isn't an object, and say which.

## 0.0.44

- A manifest file that is JSON but not an object (an array, a string) packs as it is again, as before 0.0.41, where
  0.0.43 refused it as "isn't valid JSON". Only a manifest that doesn't parse fails the pack.

## 0.0.43

- `alto-sdk pack` and `pack()` fail with "manifest.webmanifest isn't valid JSON: <why>" when the app's manifest
  doesn't parse, where they failed on a duplicate file after adding a default one beside it.

## 0.0.42

- The command is `alto-sdk`, and packing is `alto-sdk pack <dir> [--out <file>]`: the `appos-pack` bin is gone.
  A build script of `appos-pack site --out dist/app.wbn` becomes `alto-sdk pack site --out dist/app.wbn`.

## 0.0.41

- `alto-sdk pack .` packs a site's own folder: a folder with a package.json leaves out package.json, lockfiles, every
  `node_modules` and what its `.gitignore` files ignore, and any pack leaves out the bundle `--out` names, which may
  now be inside the folder. A folder with no web app manifest gets a default `manifest.webmanifest` in the bundle
  (named for the page's `<title>`, else package.json's `name`, with its `description` and any `icon*` files), and
  `alto-sdk pack` says so; `pack()` returns it as `manifest`. `alto-sdk pack --help` says what is packed.
- `"alto": { "startPage": true }`: a file-based app (one with `alto.extension`) draws its own start page. Opened
  without a file it runs (`alto.liveFile()` is undefined), where Alto would draw its page of the app's files. The app
  lists them with `alto.files.list()`, opens one in its tab with `alto.files.open(address)` and makes one with
  `alto.newLiveFile()`.
- `AppFile.actor`: a listed file's LiveWorker id, when it is on a host, so that page can show what is in each file
  (`alto.liveWorkers.open(actor)`).
- `alto.files.rename`, `move`, `delete` and `share` work for any app on its own files, named by their `address`
  (`alto.files.list()`), where they were the Files app's alone. A move names the folder by its path.

## 0.0.40

- `@alto-os/sdk/statewire`: Statewire for Alto apps, from the package rather than Alto's repository (it was
  `alto-statewire`, never on npm). The LiveWorker serves a file's Statewire host with `statewireFile` (and keeps its
  MCP events with `fileEvents`; `canWrite` and `AltoClaims` read the caller's roles), and the page connects over
  `cloudTransport`. It needs statewire 0.38, an optional peer dependency: an app that doesn't use it needs no
  `statewire`. The names are the same as `alto-statewire/server` and `alto-statewire/client`, now in one entry. The
  file's host is served with statewire's `serveHost` (0.38 moved the router it used to `@statewire/router`).
- The deprecated `alto.dbat.fetch` and `alto.dbat.token` are `backend.fetch` and `backend.token`: Alto's controls
  among `dbat.fetch`'s calls go through the shell again, instead of straight to the file's host.

## 0.0.39

- A personal host whose own page frames the app (nomOS's) counts as the app's home: when that shell names no DBAT
  broker and doesn't take `alto:dbat-broker`, `backend.fetch`'s data calls to its own files go over its port, as
  before 0.0.35's direct calls, instead of failing with `no-broker` behind Alto's "Sign in to continue" sheet.
  `backend.connect` there rejects with `unsupported`, so an app falls back to its HTTP transport. Alto's own shell, and
  files on other hosts, are as before.

## 0.0.38

- `alto()` writes each LiveWorker it builds to `backend/<Class>.js` (the first class whose `main` names that source),
  so two sources never share a module, and fails the build when the page's build already has a file there.

## 0.0.37

- `alto()` builds an app's LiveWorkers: a manifest that names a LiveWorker's source
  (`"alto": { "actors": { "Game": { "main": "backend/index.ts" } } }`) gets it bundled into the app as one ES
  module (only `cloudflare:*` and `node:*` stay imports), and the built manifest names that module. In
  the app's own backend code, `react` is `@assistant-ui/tap`'s react-shim when the app has it, as statewire hosts
  need. A manifest that names a built module already is left as it is.

## 0.0.36

- `pack()`, and the `alto()` Vite plugin and the Next.js adapter that use it, write an Alto bundle: a `.wbn` whose
  integrity section holds a SHA-256 of each file (and of the index and primary URL), unsigned. A build with a file of
  the chunk cutoff or more is packed as before, with chunk tables. Alto, `@assistant-ui/appos-host` 0.0.50 and the
  CLI read both formats.
- A file made on this device while signed out moves to a host only for an app whose manifest says
  `"alto": { "movesIn": true }`; any other app's file stays on this device.
- `LanguageModel`: with tools, Stop now stops before the next tool call runs, and each call it didn't run gets an error
  result ("Stopped before it ran."), so the conversation never holds a call without a result.

## 0.0.35

- `alto.embedFile(slot, address)`: a file shown in this page, in the app that opens it, live and read-only. Alto,
  not the app, finds the file at the address, checks the person may open it and that its app allows it (the file's
  app's manifest says `"alto": { "embeddableFiles": true }`), and runs that app's frame on it over the slot as a
  viewer, whatever the person's role, so nothing clicked in the slot changes the file. The app gets `{ remove() }`, as
  from `alto.embed`, and never the file's data, its app or a token. A file that won't show (can't be opened, or its
  app doesn't allow it) shows "Can't open this file" and why in the slot. The slot keeps the size the app gives it.
  `alto.setSelection` reaches it as it reaches an embedded page.
- A file shown in another app (its hello's `embedded.role` is `"viewer"`) sends `x-alto-role-cap: viewer` on its own
  calls to its host (`alto_cap=viewer` on a socket): the host runs them as a viewer.
- Fixed: importing `@assistant-ui/appos/next` (0.0.33, 0.0.34) threw ERR_INVALID_URL_SCHEME, and so did
  `@alto-os/sdk/vite`. Publishing now checks that every built entry imports in plain Node.
- Fixed: a sign-in (`liveWorker.oauth`'s `signIn()`) rejected with `timeout` ("Alto did not answer") after 20
  seconds while Alto's "wants to sign you in" dialog still waited on the person. Requests that wait on the person
  (sign-in, `permissions.request`, `connections.add`, `install`, connecting another host) no longer time out while
  they decide; Cancel rejects with `declined` as before.
- Fixed: on a page Alto served whose sandbox agent didn't run (a policy or browser refused it), the SDK took the page
  framing the app for Alto. It now talks to no parent there: calls reject with `no-shell`.
- Notifications reach people's devices. An app that lists `"notifications"` in `alto.apis` has its LiveWorkers'
  `env.alto.notify()` notices pushed to the devices where the person turned notifications on, even with Alto
  closed, once they allow the app (Alto asks as it opens; the frame can't ask). A manifest without `alto.apis`
  doesn't get it. `notify({ title, body?, user?, key? })`: a newer notice with the same `key` (1 to 64 printable
  ASCII) from the same file replaces it; `env.alto.removeNotification({ key, user? })` takes it away. A notice opens
  its file when tapped. Pushes count toward notify's 30 per file per hour.
  The build adds `"notifications"` to `alto.apis` when the app's code or its built LiveWorker calls
  `env.alto.notify`.
- Fixed: when the host refused the owner's Approve or Deny of a newer build (its identity couldn't be checked just
  then, the version can't run here, no update is waiting), the sheet closed and nothing said so. A sheet now shows the
  host's message, with Try again when the identity check was offline.
- Forks. "Fork…" in an app's menu makes the build on this device your own app: signed with a new key
  made here, so a new `did:key` on a new origin, with none of the original's storage, tokens, sign-ins or grants. The
  fork's signed manifest gets `alto.heritage` (`[{ did, name?, version?, build?, forked? }]`, oldest first): credit
  only, shown as "Forked from Mail by example.com" with no check mark, and never trusted for anything.
- `POST /actor/<id>/_fork` on the Alto cloud copies a file's database and blobs into a new file, of the same app or of
  a fork of it. Owner only, from Alto's own page; the vault, sharing, links, web access and schedules are never
  copied.
- `alto.files.fork(key, { into? })` (the Files app only): "Duplicate" and "Fork into <fork>…" on a file's menu. With
  `into` (a DID from the file's new `forks` field in `alto.files.all()`: the forks the user made on this device),
  Alto asks the owner first; it rejects with
  `cancelled` on a no. Resolves to the copy's name.
- `backend.fetch` sends the app's data straight to its file's host with the app's own token (DBAT), never through the
  shell; Alto's controls (`/actors`, `/trash`, a file's `_info`, `_members`, `_profiles`, `_upgrade`, `_invite`,
  `_join`, and the calls only the shell makes) still go through it. With nobody signed in, or a host without a broker,
  it rejects with CloudError `no-broker` (and Alto shows Sign in) instead of answering a 401.
- `backend.connect` answers a real `WebSocket`, opened straight to the host the same way, not the shell's
  `BackendSocket`. Its `protocol` is `""` when the backend chose none.
- `backend.token()`: the app's own token, `{ token, expires_in }`.
- Each direct call goes to the host of what it reaches, with that host's token: a file on another host to that host,
  and the app's server (`/server/…`, `/whoami`) to Alto's own, whichever file the frame runs.
- `BackendSocket` is now only a deprecated name for `WebSocket`. The shell still relays sockets for apps built on 0.0.34 and older, until Jan 14, 2027.
- Deprecated: `alto.dbat.token`, `.fetch` and `.connect`, now `backend.token`, `.fetch` and `.connect`. They stay
  one more release.
- Experimental: `alto.dbat.connect(path, protocols?)`, a WebSocket to the app's backend straight from its origin with
  its own token (in the `alto.bearer.` subprotocol), so live connections don't pass through the shell either. The host
  checks it as it checks `alto.dbat.fetch`.
- Copies of a `did:web` or `did:plc` app follow the feed its DID document names (the `AppOSUpdates` entry), re-read
  with every identity check, over the manifest's `alto.update`. `alto.update` is the feed of a `did:key` app, and the
  fallback when the document names none; `alto publish` warns when the two differ.
- `alto.dbat.fetch()` shows the same sheets as `backend.fetch` for what the person can act on: Sign in when they're
  signed out of the host, and a file's pending or denied upgrade.
- `alto.dbat.fetch()` and `.token()` for a file on another host whose broker wants the person first (sign in
  there, or let this Alto use their account): the shell shows "Connect <host>", opens that host's sign-in in a window
  of its own, and the call asks again once the host hands out tokens.
- Experimental: host-owned sign-in. `liveWorker.oauth(client)` answers where the file's sign-in to a provider stands
  (`OAuthState`: `needs-client` with the host's `redirectUri` and `setClient`, `signed-out` with `signIn()` and the
  last try's `error`, or `signed-in` with `signOut()`); `client` (`OAuthClient`) names the provider's endpoints, scopes
  and the config names of its client id and secret, never the values. Google's code goes to the host's
  `https://<host>/dbcr/<app DID>/callback` and on to the file's backend, which redeems it; the backend asks for a
  token with `env.alto.oauth(client).token()`. The page never sees a code or a token, and no frame or third-party
  cookie is involved, so it works in Safari.
- Removed `alto.relay` and `alto.signInRedirect` (experimental, deprecated): sign-in is host-only, and Alto's shell
  takes the tab only to the open file's own host (`/dbcr/<DID>/start`). Use `liveWorker.oauth`. The manifest's `"sign-in"` covers `liveWorker.oauth` too.

## 0.0.34

- `LanguageModelCallUsage.finishReason`: why each model call ended, as the AI SDK's `FinishReason` (`"stop"`,
  `"length"`, `"content-filter"`, `"tool-calls"`, `"error"`, `"interrupted"` or `"other"`), on the session's `"usage"`
  event. `"length"` means the answer was cut off at its output limit, which may be below `maxOutputTokens` when the
  shell shortened the call to fit the app's AI spend limit: check it instead of comparing `outputTokens` with the limit.

- `alto.dbat.token()` (experimental): a DID-bound token from the host this app runs on, `{ token, expires_in }`, for
  this app only (`aud` its DID, `origin` its origin, 10 minutes), from the host's broker frame window to window; the
  shell never holds it. A backend checks it with the host's `/.well-known/openid-configuration` `jwks_uri`. Rejects
  with `"no-broker"` on a shell without one, else with the broker's error.
- `alto.dbat.fetch(path, init?)` (experimental): a call to the app's backend on the host (`/actors`, `/actor/<id>/…`,
  `/server/…`, as `backend.fetch` takes them), sent straight from the app's origin with its DBAT token, so the shell
  never sees it or what it carries. The host takes the token only from the origin it was handed to. Not for live files
  on other hosts or live connections, and Trash, deleting, sharing, opening to the web and agents answer 403
  `"shell-only"`. `backend.fetch` is unchanged. The calls go to the host the app's file names (a cloud file's, or with
  none, the shell's own origin as the browser says it), never to a host the page names: a page whose broker is on
  another host rejects with `"wrong-host"`. On a site (@alto-os/host), which opens no file, they go to the site's host.
- `alto.relay.claim()` also resolves with `authorize_hash`: the relay's base64url SHA-256 of the `authorize` URL it
  sent the person to. Compare it with the one you made, since a shell could swap in another sign-in page.

## 0.0.33

- `alto.relay.url()`'s label is the whole SHA-256 of `"alto:relay\n" + DID`, 52 base32 characters, as every Alto
  label now is: each app's relay has a new address, so register its new `/callback` with the provider.
  `alto.relay.claim()` sends `{ did, chain }`, and the relay checks both before the person's tap reaches its storage.

- `alto.relay` (experimental) follows the DID-Bound Code Relay (DBCR): every app has a relay of its own,
  `alto.relay.url()` (async: `https://<label>.relay.auiusercontent.com`, from the app's DID), and there is no shared
  relay. `alto.relay.start(relay, { authorize, claimState })` takes the provider's whole sign-in URL and the app's own
  state; `alto.relay.returned()` reads how the tab came back (`{ ok: true }` or `{ error }`); `alto.relay.claim(relay,
  iframe)` resolves with `{ did, claim_state, result: { code } }`, and rejects with `"none"`, `"wrong_origin"` or
  `"expired"`. The relay's claim frame hands the code, on the person's tap and with storage access, to this app's
  origin only.
- `alto.signInRedirect(url)` (experimental): DBCR's Go. Takes the whole tab to a relay's `/start` once the person says
  yes to Alto's question naming its origin; Alto adds its own part (`shell`, `redirect_uri`, `state`), and reopens
  the app with `dbcr=ok` or `dbcr_error` in its address. No `return` any more.
- `alto.onLiveFileRemoved`: the shell keeps the removed files' ids until the callback's promise resolves, so a launch
  closed before its deletes ran (or a callback that rejects) gets the same ids again next launch. Up to 5000 wait, not 200.
- `alto.files.delete(key, { expect })` (the Files app only): `expect` is what the caller showed the person, `"trash"`,
  `"delete"` or `"remove"`. When the shell would now do something else (the file's app was installed in another tab
  while the menu was open, say), it does nothing and rejects with CloudError `"changed"`, whose `details.kind` is what
  it would do now. Without `expect`, nothing changes.
- OS roles: one app per person does a job for every other app, picked in Alto Settings under Roles and nowhere
  else. The first is `ai-gateway`, which serves every app's AI calls. An app declares the roles it can fill in its
  manifest (`"alto": { "roles": ["ai-gateway"] }`); as shipped, Alto offers only the apps it lists for a role by DID, and
  any other with developer mode on. The holder's home file gets the host's calls with `env.alto.caller().serving`,
  `{ role, app }`, naming the app that called. Nothing changes for apps that call AI: `alto.LanguageModel` and the AI
  SDK in an app's server keep working, served by the person's AI gateway app when they picked one, else by Alto's
  own. A gateway app's missing setup fails a call with `not-configured`.

## 0.0.32

- `alto()` and `withAlto` read the app's built server (`alto.server`) for `alto.apis` too: a model call there (the
  AI SDK's gateway provider, model strings) adds `"ai"`, so a server's AI isn't refused after its next build. A
  manifest whose `alto.server` module the build doesn't have gets `"ai"`.

## 0.0.31

- `alto()` and `withAlto` see `alto.files.delete()` as the `"files"` API too: the calls they look for are now every
  call of `alto.files`, kept in step with it. They look only for calls on `alto.files`, so an app's own `files`
  object (an IndexedDB store, a Map) no longer counts.
- An app's server's model calls are refused with code `"not-declared"` when its build's manifest lists `alto.apis`
  without `"ai"`, before any grant is read.

## 0.0.30

- An app's manifest lists the Alto APIs it may use in `alto.apis`: `"ai"`, `"microphone"`, `"files"` and
  `"install"`. It is a ceiling, not a grant. In a manifest that has the field, a call to an API it doesn't list fails
  at once with code `"not-declared"`, naming the entry to add, and Alto asks nothing: `alto.LanguageModel` and
  `aiCall` without `"ai"`, `alto.voice` without `"microphone"`, `alto.files`, `newLiveFile`, `openLiveFile` and
  `shareFile` without `"files"`, `alto.install` without `"install"`; `alto.permissions.query()` and `request()` of
  `"ai"` or `"microphone"` reject the same way. `"files"` and `"install"` are declared, with no prompt; `"ai"` and
  `"microphone"` are still asked the first time a feature needs them. A manifest without `alto.apis` keeps every API,
  as before. What `alto.network`, `alto.actors`, `alto.server`, `alto.connections`, `alto.storage`,
  `alto.openWeb`, `alto.mcp` and `alto.permissions` declare stays theirs.
- `alto()` (Vite) and `withAlto` (Next.js) fill the built manifest's `alto.apis` with the APIs the app's code
  calls, keep what it lists, and say what they added. A manifest without the field gets one.

## 0.0.29

- `alto.liveWorkers.revoke(id, user)` takes the person's role away again, as before 0.0.28, from the app's page or
  its server: removing access is the app's to do. 0.0.28 opened the Share sheet instead, which an app's server, with
  no one to click, could not use. Adding someone, changing a role and making links stay the Share sheet's.

## 0.0.28

- Who a file is shared with is the person's choice in Alto's Share sheet, never an app's call.
  `alto.liveWorkers.revoke(id, user)` opens the Share sheet for the file, where its owner takes the role away, and
  resolves once it shows. An app's own calls to a LiveWorker's `_members`, `_links`, `_invite` or `_join` are refused
  (403 `shell-only`); the first three open the Share sheet instead.
- A share link is joined in Alto, once the person says yes to it, before the app opens. `liveWorkers.launched()`
  still answers the link's LiveWorker, joined.

## 0.0.27

- An app's server (its route handlers, `alto.server`) runs only in the Alto cloud inside Alto. Signed out, its
  routes answer 401 `{ "error": "sign-in-required" }` and Alto shows "Sign in to use this app" in the app's pane;
  with the cloud unreachable (or none in that Alto) they answer 503 `{ "error": "cloud-unavailable" }`. The page
  loads `/_alto/server.js` only with no Alto shell: in a tab of its own, or embedded in a site with @alto-os/host.

## 0.0.26

- A Next.js app's route handlers no longer run in the page when the Alto cloud can't be reached: the request answers
  503 `{ "error": "cloud-unavailable" }`, and the page doesn't load `/_alto/server.js`. Signed out, outside Alto
  and in a site's embed, the page still runs it.

## 0.0.25

- `alto.openSettings()` opens Settings only from the person's click or key press in the app, within a few seconds of
  it. A call without one (on load, from a timer, after an error the app wasn't asked about) rejects with code
  `"needs-user-gesture"` and nothing opens. Call it from a button's handler, as after a `"not-configured"` error.

## 0.0.24

- `alto.launchData()` is deprecated: nothing makes file links (`#d=`) any more. It goes in the next release, with the
  shell's opening of those links and of a bare `/a/<did>`.
- The SDK's sheets name the app as Alto does, from its manifest (`short_name`, `name`), else its page's `<title>`.
  `alto.setName()` is deprecated: drop the call (it still names the sheets while it stays).
- `alto.share(id)` opens Alto's Share sheet for the file and resolves once it shows. It no
  longer makes a link of its own or takes a role, and answers nothing: the person makes and copies links in the sheet.
- `alto.openShare(id)` is deprecated: it is the same call as `alto.share(id)`, an alias for now.
- `alto.LanguageModel`: `maxOutputTokens` on `create()` and `prompt()`, how much one model call may write (4,096
  unless set, up to the model's most); `stopWhen` on a prompt, called after each step that called tools, which ends
  the prompt when it returns true; `usage` counts `cacheReadTokens` and `cacheWriteTokens`. The shell now caches every
  call's prompt (Anthropic's automatic prompt caching) unless the call places its own breakpoints, so a session's
  later prompts read the conversation from the cache. A prompt with `stopWhen` has no 32-step limit: it ends its own
  loop. A call the model refused rejects with code `"refused"`, after the shell's refusal fallback (on every Claude
  model but Haiku) had its turn.
- `LiveWorkerInfo.storage`: the room a file's blobs have, `{ bytes, blobs, most }`, as the cloud already sent it (null
  on a host that keeps no blobs).
- `liveWorkers.open(id)` joins the share link that launched the app on `id` first, so someone new to the file can open
  it. Every `open()` of it shares that one join, and the link is spent only once the join succeeds or is refused.
- `Capability` names `"local-network"`, which the shell already answers, so `alto.permissions.query("local-network")` compiles.
- `alto.onSite()`: whether a site runs the page (@alto-os/host's embed) rather than Alto.
- `pack()` now leaves out dot files and most of `.vite`, so a project's `.env` no longer lands in a bundle. `pack()` and
  `alto-sdk pack` leave out dot files and folders (`.env`, `.well-known` and the like) and all of `.vite` but
  `appos-startup.json`, as `alto pack` does, so a folder packs into the same bundle whichever command packed it.

## 0.0.23

- The optional peer dependency on `@ai-sdk/provider` is gone: only 0.0.22's removed `./ai-sdk` needed it, and npm
  enforces an optional peer's range, so 0.0.22 beside `@ai-sdk/provider` 3 failed to install (ERESOLVE).

## 0.0.22

### Fixes

- Importing the package on a server no longer throws: it reads `document.title` and `location.hash` only where they
  exist (0.0.21's index.js threw "document is not defined" in Node, as in a Next.js client component's server pass).
- `aiCall`'s stream ends with the signal's reason when the call is aborted.

### Removed: exports no app uses (Simon's export cleanup, AUI-892)

- `@alto-os/sdk/ai-sdk` and `altoModel()` are gone: `alto.LanguageModel` is how an app calls a model.
- `showSheet`, the deprecated `GithubInit` type (use `ConnectionInit`; 0.0.7's note said it was gone, it is now),
  `LiveWorker.websocket()`, `alto.liveWorkers.grant()` (a share link gives a role; `revoke()` stays),
  `LiveText.rev`, and `writeApp` from `./next` (the adapter still runs it).
- Types that were exported from their modules but never reachable from the package: `DefaultManifest`, and the
  LanguageModel helpers `Role`, `ContentType`, `ThinkingEffort`, `ExpectedIO`, `MessageContent`, `CreateMonitor`.

## 0.0.21

### The alto() Vite plugin writes no note again

0.0.20's `node_modules/.alto/vite.json` is gone: the alto CLI finds a Vite app's build as the folder whose index.html
is newest, which needs no note and works with every version of the plugin.

## 0.0.20

### The alto() Vite plugin names the app folder it wrote

Each `vite build` with `alto()` writes `node_modules/.alto/vite.json`, `{ "app": "<folder>" }`, as a Next build writes
`next.json`: the alto CLI finds the build from it, however the config loads the plugin.

## 0.0.19

### A Next build names the app folder it wrote

Each `next build` with the adapter writes `node_modules/.alto/next.json`, `{ "app": "<folder>" }`, the app folder it
wrote relative to the app's: the alto CLI reads it to find the build under any distDir, with or without `--no-build`,
instead of loading next.config itself.

## 0.0.18

### A build only for Alto reads the app's tsconfig as Next does

The include of the tsconfig a build only for Alto checks with is read with Next's own tsconfig parser, so a comment
after a trailing comma no longer drops the app's include for Next's default. The docs say where the build goes as it
is: `<distDir>/cache/alto/`, `.next/cache/alto/` by default.

## 0.0.17

### Pipeline the backend handle's first call

`backend.fetch()` and `backend.connect()` now queue their first request onto the `MessagePort` in the same step that
hands the port to Alto, without waiting a message round-trip for `alto:backend:reply` first.

## 0.0.16

### A build only for Alto checks its own types

0.0.15's build only for Alto checked types with the app's include, so with the app's `.next/types` (stale, or from
another build) and not its own. It now writes to `.next/cache/alto/` (the app's own `next build` empties everything in
`.next/` but `cache/`, and every app ignores `.next/`), and checks types with `node_modules/.alto/tsconfig.json`,
which now extends the app's tsconfig and includes what the app's includes, but for `.next/`'s types, and the build's own
types. In 0.0.15 the build wrote to `node_modules/.alto/next/`, where the app's `node_modules` exclude kept its types out.

## 0.0.15

### A build only for Alto writes its own folder

A `next build` with the adapter set through `NEXT_ADAPTER_PATH` (`alto pack`, a site building an app it embeds) now
writes to `node_modules/.alto/next/` instead of the app's `.next/`, so it can run beside the app's own `next build`.
It checks types with `node_modules/.alto/tsconfig.json`, which extends the app's tsconfig, so the app's tsconfig.json
is left as it is. A build through `withAlto` still writes `.next/alto/` next to the app's own build.

## 0.0.14

### `alto.delayShow()`: the app says when it's ready to show (AUI-876)

Alto now shows an app's frame once its page has first painted, not at its load, so an app that builds itself in
script no longer shows blank first. An app that paints before it looks ready (a skeleton, a page that waits on data)
calls `alto.delayShow()` as it starts and the function it returns once it is ready: Alto shows the app once every
hold is released, and after a few seconds at most. Outside Alto it does nothing.

## 0.0.13

### Pack startup assets together

The Vite plugin puts the entry page, manifest, initial JavaScript and CSS first in a bundle. Once signed, a
supporting sandbox can start the app without first downloading lazy views and backend code.

## 0.0.12

### The SDK talks only to the parent Alto checked (AUI-874)

In Alto's sandbox the SDK now sends to, and hears from, only the parent the sandbox checked for the page, never
whichever page frames it. Outside Alto's sandbox nothing changes.

## 0.0.11

### `alto.restart()`, and `"clipboard"` as a permission the app asks for (AUI-856)

`Capability` gains `"clipboard"`: an app whose manifest declares `"clipboard-read"` (`alto.permissions`) asks when it
needs to read, with `alto.permissions.request("clipboard")`. Its frame may read only from its next launch, so on
`"granted"` it calls the new `alto.restart()`: Alto starts the app again in a fresh frame, on the page it was on. The
promise never resolves; it rejects where nothing can restart the app, and outside Alto it reloads the page.

## 0.0.10

### `pack` keeps a build's own `node_modules` and TypeScript's standard library (AUI-856)

`pack` (`@alto-os/sdk/pack`, and so `alto()` for Vite and the Next.js adapter) now keeps `node_modules` folders
below the top of a build's output, a library the app serves as files, and still leaves out a project folder's
installs. It follows no symlink out of the folder, and it keeps TypeScript's `lib.*.d.ts` files, which an editor in the
app reads, while leaving out other declarations.

## 0.0.9

### `"atproto"` is a connection: apps publish to the person's Atmosphere account (AUI-856)

`Capability` gains `"atproto"`. An app declares `alto.connections.atproto { "scopes": ["repo:<collection>"] }`, asks with
`alto.permissions.request("atproto")`, and publishes with `alto.connections.fetch("atproto", …)`: only creating,
changing and deleting records of the declared collections in the person's own repo.

## 0.0.8

### `alto()` for Vite takes the app's server (AUI-844)

`alto({ server: { main: "server.ts", routes: ["/api/chat"] } })`: `vite build` bundles `main` (a module whose default
export is `{ fetch(request) }`) into `_alto/server.js`, declares it as the manifest's `alto.server`, and runs it from
the page where Alto has no cloud for the app, as `withAlto` does for a Next app's route handlers.

## 0.0.7

### `withAlto` puts the Next.js adapter in next.config, and it needs no esbuild install (AUI-843)

`import { withAlto } from "@alto-os/sdk/next"` and `export default withAlto(nextConfig, { out, manifest })`:
it sets `adapterPath`, so `next build` packs the app into `out` (relative to the app's folder, default `dist/app.wbn`),
and `manifest: false` works as in `alto()` (the build fails when no page links a manifest). `next dev` is untouched,
and a `NEXT_ADAPTER_PATH` in the environment still wins. `ALTO_OUT` is no longer how an app names its bundle: use
`out`. The adapter now bundles with `esbuild-wasm`, a dependency with no install script, in place of the optional
`esbuild` peer: a Next.js app drops `esbuild` from its devDependencies (and pnpm's `allowBuilds` entry for it).

### `alto.connections`: accounts at other services, GitHub the first (AUI-800)

`alto.connections` lists, adds, removes and fetches through a person's connections (`list()`, `add({ url, label })`,
`remove(id)`, `fetch(id, url, init)`), declared in the manifest's `alto.connections`; the app never sees a token or a
key. New types `Connection` and `ConnectionInit`. `alto.github` stays, now a connection; its `fetch` takes a
`ConnectionInit` (`GithubInit` stays as a deprecated alias of it).

### `alto-sdk pack <dir> [--out <file>]`, a bin (AUI-843)

The package now has a command for `pack()`, for an app built without Vite or Next.js: `alto-sdk pack site --out
dist/app.wbn` packs the folder (`--out` defaults to `dist/app.wbn` and must be outside it; `[hash]` works as in
`pack()`) and prints what it packed, as `alto()` does. `--help` says the rest.

## 0.0.6

### Breaking: `@alto-os/sdk` is the app side; the host side moves to `@alto-os/host` (AUI-843)

`@alto-os/sdk` is now what an app imports: the SDK (`alto`, `alto.LanguageModel`, the backend handle,
LiveWorkers, …, until now the unpublished `alto-client`), `./ai-sdk` (`altoModel`), and the build tools `./vite`,
`./next` and `./pack`, unchanged. What a website that runs apps imports (`embedApp`, `loadBundle`, `aiGateway`, the
types, `./react` with `<AltoApp>`, `./server` with `aiResponse`, `aiErrorResponse`, `readErrorReports`) moves to
`@alto-os/host`, under the same names. No re-exports: a site imports
`@alto-os/host`, `@alto-os/host/react` and `@alto-os/host/server` in place of
`@alto-os/sdk`, `/react` and `/server`, and an app imports `@alto-os/sdk` in place of `alto-client`.

### `alto()` links the app's manifest, and writes one for an app without (AUI-843)

Alto requires a web app manifest and finds it as the web does, by `index.html`'s `<link rel="manifest">`. When the
page links none, `alto()` now adds the link: to `public/manifest.webmanifest` or `public/manifest.json`, or, for an app
with neither, to a `manifest.webmanifest` it writes into the build and serves in `vite` dev, named for the page's
`<title>`, else `package.json`'s `name` without its scope, starting at `/`. The page's own link always wins.
`alto({ manifest: false })` adds nothing (a new option). The Next.js adapter likewise links `public/`'s manifest or
the one it writes from every page that links none, and names the one it writes the same way (a `<title>` with `&amp;`
now reads `&`, and a package name loses its scope).

### Breaking: `vite build` and `next build` write only the bundle, `dist/app.wbn` (AUI-843)

`alto()` now has Vite write the unpacked app into `node_modules/.alto/dist/` and packs it into `dist/app.wbn` (in
`build.outDir`), so `dist/` holds only the bundle; a build empties `dist/` first, as Vite does. The default was
`app.wbn` in the Vite root. `out` still names any other path. The Next.js adapter packs into `dist/app.wbn` too (was
`app.wbn`); `ALTO_OUT` still names any other. `alto sign`, `pack` and `push` find a Vite build in
`node_modules/.alto/dist/`.

## 0.0.5

### Breaking: `<AltoApp>` moves to `@alto-os/sdk/react` (AUI-825)

`import { AltoApp, type AltoAppProps } from "@alto-os/sdk/react"`. Everything else stays in
`@alto-os/sdk`, which now loads no React: a site that uses `embedApp` or `loadBundle` without React builds
without installing it. In 0.0.4 the entry imported `react` at its top, so a bundler failed on it (Vite:
`MISSING_EXPORT`) unless React was installed, though React is an optional peer.

### The Next.js adapter packs the build (AUI-825)

`@alto-os/sdk/next` now packs the `.next/alto/` folder it writes into an unsigned `.wbn` after `next build`, as
`alto()` does for `vite build`: `app.wbn` in the app's folder, or the path in `ALTO_OUT` (relative to that folder,
`[hash]` as in `pack()`). An app no longer needs its own script calling `pack()`.

### esbuild is an optional peer (AUI-825)

Only the Next.js adapter uses esbuild, so it is no longer a dependency: installing `@alto-os/sdk` runs no install
script, and pnpm 10+ no longer stops a fresh install to ask about esbuild's. A Next.js app adds `esbuild` to its
devDependencies; without it the adapter says so. esbuild works without its install script (with pnpm,
`allowBuilds: { esbuild: false }`).

## 0.0.4

### Breaking: `alto.ai.stream()` is gone; `alto.LanguageModel` is the Prompt API (AUI-799)

`alto-client`'s `alto.LanguageModel` (also exported as `LanguageModel`) has the browser's Prompt API shape
(`availability()`, `create()`, `params()`; `prompt()`, `promptStreaming()`, `append()`, `clone()`, `destroy()`,
`measureContextUsage()`; `initialPrompts`, `responseConstraint`, `tools` with `execute`, `signal`), over the same
`alto:ai` call, with Alto's `model` hint, `usage` and `reasoning` as additions. `alto.ai.stream()` and the `ai`
namespace are removed: use `session.promptStreaming()`, or `altoModel()` from `alto-client/ai-sdk`.

The host's `ai` port (`serveAiPort`) now adds what each call cost to its `finish` part, as `providerMetadata.alto`
(`{ model, costUsd }`).

### Breaking: `@alto-os/sdk/next` no longer exports `serverEnvNames` (AUI-777)

Nothing called it: the adapter reads the app's server env itself when it builds. The build still lists the server env
names it finds, as before.

### Breaking: light or dark is plain `prefers-color-scheme` (AUI-799)

`colorScheme` on `<AltoApp>` and `embedApp` is unchanged: it sets the iframe's CSS `color-scheme`, which the browser
makes the app's own `prefers-color-scheme` (WebKit, and Chrome from 159), from the app's first paint and live as it
changes. That is now the only channel. Removed:

- The `alto:color-scheme` message. The host no longer sends it, and the sandbox ignores it from older hosts.
- What the sandbox did with it in the app's page: the `dark` class, `color-scheme` and `data-alto-color-scheme` on
  `<html>`, the `alto:color-scheme` window event, and `<html data-alto-theme="manual">`.
- `theme` (`get`, `onChange`, `autoApply`), `alto.theme` and the `ColorScheme` type from `alto-client`.

An app styles with `@media (prefers-color-scheme: dark)`, `light-dark()` or Tailwind's `dark:` on the media query
(`@custom-variant dark (@media (prefers-color-scheme: dark))`, not `.dark`), and reads the scheme with
`matchMedia("(prefers-color-scheme: dark)")` and its `change` event. In Chromium before 159 the app follows the
system instead.

### Added: `@alto-os/sdk/vite` (AUI-799)

`alto({ out })` is a Vite plugin that packs what `vite build` writes into an unsigned .wbn at `out`, relative to the
Vite root (default `app.wbn`; `[hash]` as `pack()` takes it). It runs on `vite build` only, and a failed build is left
alone. `vite` is an optional peer (`^8`).
