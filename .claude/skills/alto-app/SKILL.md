---
name: alto-app
description: Make an Alto app in this repo, or design, restyle or add to one under apps/. Covers the whole way from a one-line idea to an app that runs (the file and its backend, live state, agent tools, the page, the icon, checking it) and the design system every new app is drawn in (the kit). Use it whenever someone asks for a new app, screen, panel, menu or dialog in apps/, even if they say nothing about how it should look.
---

# Make an Alto app

An Alto app is a static page plus one small backend per file. People own the files; the app is a screen over them. Every
file is live for everyone on it, and for their agents, through the same commands.

Read [design.md](design.md) before you write any markup or CSS. It is how every new app looks. If the person asks for
another look, theirs wins.

## 1. Decide before you build

Settle these from what was asked. Ask only if a wrong guess would mean starting over.

- **What one file is.** A deck, a board, a trip. New opens a blank one at once, with no question: a draft
  until the person saves it. If the app is one thing per person rather than many files, it is `--single` (a home file,
  `alto.home`, and no New).
- **What the person sees first**, and the one thing they do most. The page is built around that, not around a menu of
  features.
- **What an agent does with the file.** These are the MCP tools, and the page uses the same commands.

Look through `apps/` first: one that does nearly this is a better start than a blank page.

## 2. Make it

```sh
pnpm app:new <name> "<Title>" --description "<what it does, in a line or two>"   # add --single for one file a person
pnpm install
pnpm app:stub <name>                                                             # the page, live, at the address it prints
```

`app:new` copies `apps/baseline`, which already has everything apps share: a live file, roles, agent tools, updates and what Alto's assistant may do in it,
on a page drawn with the kit. Read the files below before you change them, then replace its notes with your app. Mint makes and holds the app's signing key (sign in first: `node apps/mint/cli/mint.ts login`); no key file is made.

| File | Holds |
|---|---|
| `backend/src/host.ts` | `Store` (SQLite), the `State` the page shows, the `Commands`, the MCP tools |
| `backend/src/index.ts` | the LiveWorker. It rarely changes |
| `src/main.tsx`, `src/styles.css` | the page, and only the CSS that is this app's own |
| `src/offer.ts`, `src/assistant.ts` | What Alto's assistant may do in the file (`alto.experimental.assistant`): tools over the page's commands. Alto keeps the chat, asks the person before it first works in a file, and shows it only in Alto's own apps. Each tool says with `writes` whether it only reads or writes text that is never code; one that changes something says what with `change`, and `loses` where that can't be had back: then Alto asks first. What it changed is marked on the page, with Undo and Accept (`alto-ui/flag`). An app has no chat of its own |
| `src/note.tsx` | a note's card, with its small picture |
| `src/moves.ts`, `shared/order.ts` | dragging a note to another place on the wall |
| `src/bar.tsx` | the bar (`alto-ui/file-bar`): the file's name with its menu, who is here, Share. Here are the app's own items in that menu. A `--single` app has one file, so give it a bar of its own, without New, Open, Rename and Delete |
| `manifest.json` | name, description, the Alto APIs it uses (`alto.apis`), and `alto.mcpListing` |
| `public/icon.svg` | the icon. The copy has Baseline's notes: draw this app's own, by the drawing rules of the `app-icon` skill in `workers/dashboard/src/lib/dev-skills.ts` (its file names and tools are for dev apps), and look at it |

Put it under the category Explore lists it in for the team, by what it is for: `UNPUBLISHED_CATEGORIES` in
`workers/dashboard/explore/categories.ts`. One left out lands under Other.

## 3. Build it right

**Data**
- Real data goes in the file's backend. The page's own storage is a cache that Safari empties at every quit: a view
  setting at most. Every browser tab shares `localStorage`; `sessionStorage` is one browser tab's, shared by every file of the app open in Alto there, so what is true of one file has the file's id in its key.
- What waits on who is signed in listens for the account too, not only to its own data: a page that starts again may ask
  before the sign-in is read, and nothing of its own changes once it is.
- `alto.liveFile()` with no `actor` is a file on this device that no host has taken yet. That happens signed in too
  (the host can't be reached), so it is no proof that nobody is signed in: only a `signed-out` CloudError is.
- A person's id is their host's own: the same person has another on each host. What they wrote is kept in the browser with
  `alto-ui/own-kept`, which knows that. Code that compares ids itself, before it deletes above all, compares the host first.
- Use `own.keep` to replace a whole value. For a list several windows add to, use `own.change` so each update includes what the others wrote.
- A copy of what a file has, for a page to show while the file can't be reached, is kept with `copies(name)` (`alto-ui/copies`, packages/ui/src/storage/copies.ts).
- An app that keeps such a file's work in the frame (`"alto": { "movesIn": true }`) moves it into the file's backend with
  `useMoveIn` (`alto-ui/move-in`), which asks before work joins a file in use or one others can open, only ever adds, goes on after a
  move was cut short, and says what stays on the device. It is drawn by `MoveQuestion` with the kit, by `MoveNotes` with `alto-ui`.
  Riff still has a move of its own (`apps/riff/src/engine/store.ts`), which asks nobody: don't start from it.
- Data merged by whose write is newest (a live text two pages write, as Canvas's link board): stamp a change
  max(now, the newest stamp seen + 1), never the bare clock, which is behind on some page.
  Two pages can stamp alike, so such a merge needs a tie-break every page agrees on (Canvas compares the versions'
  text). And whoever can write the shared text can write any number: bound every number read from it (Canvas takes
  whole-number stamps up to 1e15). Bound a merged stamp by a constant, never by this page's clock, which may be far
  behind the others'.
- A page or a tool that saves a whole text also says which version of it it changed, and the host refuses a stale one or
  merges it (`alto-ui/merge-lines`; for what agents write, `alto-ui/given-texts`, as IDE does): else typing erases what an agent wrote in the same moment. Try that in
  the stub, an agent's write between the last key and the save.
- A change to how two people's edits are laid together (`both` in `apps/pages/shared/doc.ts`, `alto-ui/lay-blocks`, `alto-ui/tables`, `alto-ui/rebase`) is tried with a
  script of your own, not committed: bundle the merge from before the change and from after it, and give both the same 100,000 or more generated
  pairs of edits, each in both orders. Have pairs where one or both add words, take some out, mark them, and make the same change; put signs in the words
  (`[`, `*`, a backtick). Compare the letters, and each letter's marks, link and colors: nothing either one put in may be missing from every copy,
  and no pair that came out whole in one block may come out as two. Two runs: one with each letter once, so that a letter in the result says
  whose it is, and one of ordinary words that share letters ("Sam or Susan", "plan" and "plans", the same word twice), where no mark may stand
  on a word nobody marked, and no marked word may be gone from every copy. Then 30 pairs from real life by hand, with what a person expects written down first.
- A command names things by id, changes as little as it can, and gives the same result when it is sent twice: the page makes a new thing's id, so adding
  it again adds nothing (baseline's `add` is simpler than that).
- ⌘S is Alto's: it asks a draft's name and folder, and says Saved. An app with text of its own still to write holds the
  key (`preventDefault`), writes, and sends the same key on once that worked (Markdown does). A change to what the shell
  does with a key greps `apps/` for it.
- Read what you need from an element of a list in the state before you change that list: after a removal, the same
  variable is silently its neighbour.
- Once an app's feed has a build, a change to its SQLite tables says what happens to the rows files have already.
- Check every input in the command, with limits, and refuse in words a person can act on:
  `throw new StatewireReject("A list holds at most 500 items.", { code: "full" })`. Check `canWrite(this)` in every command
  that changes something.
- People and agents share the commands. A tool's description says what it does and what it answers, so an agent needs
  nothing else. After moving where data lives, or changing how the app shows something, reread the MCP server's instructions and every tool's description for
  what they say about it.
- In an agent session an agent hears only the events it subscribed to. Mark the few it opens your file for, such as a person asking it
  for something, with `onOpen: true` in `unstable_useMcpEvent` from `@alto-os/sdk/statewire/mcp`: opening the file subscribes it. Five a file at most.
- An event an agent should act on names the tool that reads it: `events.emit(name, data, this.caller, { tool: "show", args: { key } })`.
  An agent on a host hears an event's name and an id, never its text, and gets that tool as the command to run. The tool
  is named with one of these words alone, or the agent may get no command: `inbox`, `waiting`, `show`, `thread`, `read`, `get`,
  `list`, `status`. It has `readOnlyHint: true`, answers with what waits on that agent and says who wrote each part.
- `alto.agents.start({ provider })` names the agent ("claude", "codex", "antigravity"): Alto's sheet offers it first and
  the person may pick another, so read the session's `provider` rather than assume yours. One no host runs yet rejects
  with "unsupported": have a way to do without it. `model` and `effort` are only a suggestion: the person may change or
  clear them, and the app isn't told.
- `alto.agents` (list, watch, end, show) answers with the viewer's own sessions that have the file open, not the
  file's: a page another editor opens sees none of the owner's. Never take a session missing from it as ended; act on
  an end the page heard (watch's `"ended"`). For one that ended while no page looked, keep who bound it (the command's
  `this.caller.auth`) and let the file drop only the caller's own that their `list()` no longer has (Community's page, `apps/community/src/agents.tsx`).
  The file hears every end itself first: its LiveWorker's `onSessionEnded({ session, at })` runs as a session that had it
  open ends, however it ends (Community's backend lets that session's agent go there); the page's checks are the fallback.
  The file that started a session also hears each turn its agent ends, `onTurnEnded({ session, turn, at, status })`:
  how it ended ("completed", "failed", "interrupted"), never what was said. Both events may come
  twice, for the same session or `turn` (an end with a later `at`): make their handlers safe to run again.
  `end` answers "no-session" for a session not among the viewer's (ended, or someone else's): take that as ended.
  "forbidden" is one of theirs the app didn't start, still live: never take it as ended.
- To get an answer from an agent the app started, give the file an MCP tool whose input schema is the answer's format, and
  name it in `brief`; take it only from a session the file asked
  (`apps/examples/gallery/docs/07-app-development/08-agent-integration.md`, Receive an answer).
- A new file's first contents (seeded channels, a welcome) and its tables hold only what the shipped commands can use:
  no table, column or kind of thing for a part not built yet, and no seeded text that points to one. The part adds them.
- A change that removes a field's last reader removes the field and every writer of it too (old stored data may keep
  it, unread).
- Templates to start a file from are named in the manifest (`alto.templates`). Alto opens each on a card and as a new file:
  take both from `alto-ui/templates` (`templateOnCard`, `useTemplateAsked`), as Pages and Canvas do.
- `"mcpListing": "mcp.json"` in the manifest lets App info show the MCP tools and events of an app with no file yet.
  The build writes that file from the app's own server (`scripts/mcp-listing.mjs`): never write it by hand. Code that
  reads the listing takes its path from the manifest with `mcpListingPath`, never a fixed `/mcp.json`.

**What every page handles.** The kit has a piece for each.
- Opening, and a file that won't open: `Waiting`.
- Offline, and a save that failed: `Toasts`. What the person typed is never lost.
- A new build: Alto restarts the page by itself once it looks unused. An app that keeps anything only in the page (a
  draft in a channel that isn't shown, a change on its way) says so with `alto.onRestart(fn)`: save there, then return
  `true` (all saved), `false` (not now, ask again) or nothing (Alto looks for itself, as without it). `true` speaks for
  every field, an open dialog's too (`apps/markdown/src/main.tsx`, `apps/community/src/main.tsx`). Alto asks the same
  before the person closes the tab: on `false`, or while the app is still saving after a moment (the timing is on
  `onRestart` in `packages/sdk/src/index.ts`), it asks them whether to close anyway. Whatever the app answers, Alto also
  asks when it finds something the page hasn't sent.
  Alto asks it before a background tab sleeps too (`apps/examples/gallery/api/03-app-sdk/01-app-sdk.md`, Updates and restarts).
- A viewer: no controls that change the file, and the bar says "View only" (`useCanWrite`).
- An empty file, the first thing New shows: one line on what goes here, beside the control that adds it. Opening it
  writes nothing (no seeded rows, no command sent), so Alto can hand a draft left blank out again.
- Anything that is gone for good or for everyone: `Confirm` first.
- Somebody else's change arriving while this person is typing: `useDraft`. Where two may write in one text, `useSharedDraft` (`alto-ui/shared-draft`), never a `useState` draft sent on each key.
- For late changes, compare the mark the file wrote on the thing that changed (like a picture’s time). Its neighbors can change without it moving. An optimistic mark is unconfirmed until the file answers. Send the last confirmed mark along with the pending ones.
- A change shows at once, before the server answers: `useStatewire`'s `optimistic` (`apps/docs/src/main.tsx`).

**Code an app doesn't trust.** A sandboxed frame has an origin of its own but not a thread: a script in it that never ends
freezes the page around it. Run it only after a press, never in a list or a preview (Artifacts' still pictures).
Moving an iframe in the DOM reloads it. Give its siblings stable keys so inserting one doesn't make React move the frame.

**Where an app runs.** It is a sandboxed frame: no full screen, print, `alert`, `confirm`, `prompt` or reading the
clipboard, and a request is at most 1 MB. `env.alto.blobs` takes that much in one `put`, so an app whose files are at
most 1 MB sends each in one request, with no parts. A file's SQLite holds 256 MB, and what a change
copies inside it counts twice until it is over. A model call is `alto.LanguageModel`, on the person's own key
(`apps/code/src/language-model.ts`). Leave plain links alone. On the web, a link (`<a href>`) to another HTTPS site
opens in a new tab without a click handler, also when its `href` comes from data. The browser decides whether to pass a link like `mailto:` or `vscode:` to an installed
program. Apart from web links, Alto for Mac asks the system to open only `mailto:` and `tel:` links. The iPhone app
and the local Mac preview allow only `mailto:`, `tel:`, `sms:`, `facetime:` and `maps:`.

Only where a script opens the page and there is no link to press, have the absolute URL ready before the press and
call `alto.openExternal(url)` directly from the person's tap, click or key press. It refuses `mailto:`, custom schemes
and URLs with a username or password. HTTP works only on `localhost`, `127.0.0.1` and `[::1]` for development.
If Alto refuses, never open the page another way. The person may just have said no. The SDK's reference is
`apps/examples/gallery/api/03-app-sdk/`, from `01-app-sdk.md` on.

**Code.** Less is more correct: no option nobody asked for, no dependency the repo doesn't have. Match the comments in
`apps/baseline`. No tests in the repo: write checks in a temporary folder. A helper a second app needs goes in
`packages/ui` as a module of its own (`alto-ui/find`, `alto-ui/ago`, `alto-ui/files`, `alto-ui/line-hunks` for where two texts differ), imported by both, never
copied: two copies of a rule drift. Before storing something that can be worked out (an origin, a key, a label), check
whether code in the same change already works it out from what is stored: keep the inputs, and compute the rest.
When a change makes a rule do something else, rewrite the comment that says what it does; never add a second comment
beside the old one. Check each thing a rewritten comment names (a word shown, a button, where it sits) against the code
it describes, and before naming the file a CSS comment is about, grep the class's users: a rule a second page shares
changes that page too. Before naming a new class, grep that the name isn't taken. When a change moves, renames or removes a concept (where an icon sits,
what a layout holds), rg its old name and where it was ("over the dock") across the package's comments, and fix each that
says the old thing. A part loaded lazily waits behind one skeleton: a Suspense fallback is SkeletonWait, never a bare skeleton,
and where the part then reads data of its own, one SkeletonReveal outside the Suspense covers both waits. A new
declaration goes above the doc comment of the one after it, never between them. Before wrapping a component another page already shows, rg its callers: use it as they do,
with an option if it needs one, never a copy of what it does. A fix to a write that several paths share goes where the write
is, not in the path that showed it: grep the write's callers first, and name them in your report. When what the page
shows follows the DOM (a line hidden once another element is in), write it in CSS (`:has()`) before a MutationObserver. When moving or deleting code, rg its file's name for comments
that point there, and fix each.
When you move a part into its own component, move any state that only that part uses along with it.

## 4. Look at it

Types alone prove nothing about a screen. Run `node node_modules/typescript/bin/tsc --noEmit` (an error in a file you didn't
touch isn't yours: say so and go on), then open the stub and look
at real pictures of it. A check script can import `startStub` from `scripts/app-stub.mjs` and drive the page with the
repo's Playwright (`channel: "chrome"`). The top of that file says how to call the app's tools as an agent, and its `platform`
option adds more people, whom the owner's `worker.info()` then lists in `grants`. `?info=fail` in the page's address has `worker.info()` fail.
The stub answers at once, which hides what goes wrong while the page waits. Where a page reads more as it goes (history, a long
list) or saves, have that answer take a second or two, scroll and type meanwhile, and let one be lost: in the page,
`altoStub.hold = () => new Promise((done) => setTimeout(done, 2000))`, or a `hold` that throws.

- [ ] 1280 and 375 wide, light and dark, each with a menu, a panel and a dialog open
- [ ] Empty, and with much more in it than usual, long words included
- [ ] Hover and keyboard focus on every control, and every icon button's tooltip
- [ ] `?role=viewer`, and `?info=fail` if the page calls `worker.info()`
- [ ] An agent's change through MCP shows on the open page at once
- [ ] A change to a saved format: what the last released version wrote, read by the new one, with real addresses (parentheses, `*`, `[]`)
- [ ] Before landing a change to `apps/shortcuts/src/extract.ts`, compare it locally with the previous version. Every difference needs a reason, and many differences are a no.
  Have real texts with their answers written by someone who hasn't read the code. Include unit prices (`$0.0025`), and a phone number or a date right before a price. Keep the script outside the repo.
  For **Clean up items**, check that `> - 5 eggs` becomes `5 eggs` while `>= - 5 °C` and `> − 5 °C` stay intact.
- [ ] A change to pasting: a plain and a rich clipboard, and a drop
- [ ] A change to an editor: on an empty page too, with a look at what is sent and at what Undo does
- [ ] For changes to focus, the caret or scrolling, run the app stub in Chromium, Safari (WebKit) and Firefox.
  Try each affected app and other apps with the same kind of text box. For textareas using `ownUndo`, Tab out and back
  and type immediately in Braindump, Markdown, Slides, Shortcuts (`useCodeText`) and Stickies (`useSharedDraft`).
  Repeat with someone else inserting words above the caret while focus is elsewhere.
- [ ] The checklist at the end of design.md
- [ ] No errors in the console
- [ ] After changing how ids are matched, try a deletion and a rewrite together locally. Merge in both orders with someone else’s edit to the deleted item and check where their words land. Then have two people change different parts of one unnamed item, its id sent: it stays one.
  Try both an agent editing the file and the assistant in the page. Have each replace an unnamed item without sending ids, edit another item, then merge a late edit to the original. The late edit stays with the original.

Fix what you see before you say it is done. Then tell the person how to open it, and what you didn't check.

Every app can be removed, Alto's own too, and stays removed until the person adds it again: no update, catalog or
sign-in brings one back (`SLOTS` in `workers/dashboard/src/apps/catalog/public-apps.ts` has the ones Home starts with).

Publishing an app, and adding it to the App Store's catalog, is for a person to decide: ask first.
