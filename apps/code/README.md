# Code

`apps/code` (did:web:alto-os.com:apps:code, moved from
did:web:appos.assistant-ui.workers.dev:apps:code: both DID documents come from
`workers/dashboard/public/apps/code/did.json`, `workers/dashboard/app-moves.ts`) is Code-OSS, the MIT core of VS Code,
built from source: Microsoft's own web build is licensed for development
devices only. `node apps/code/workbench/build.ts`
clones the pinned tag (1.151.1, pinned there) into
`~/.cache/alto/vscode-<version>` (or uses `VSCODE_SRC`), applies
`apps/code/workbench/patches/`, runs `gulp vscode-web-min` with the Node in
its `.nvmrc` (through fnm) and copies the build, trimmed
(`apps/code/workbench/trim.ts`), into `apps/code/public/vscode/`
(gitignored), which `vite build` puts in the bundle. The signed bundle is
111 MiB, under the 128 MiB the local relay takes (`scripts/dev/relay.ts`), with
TypeScript's language features, the extension runner's esbuild and the
terminal's Linux in; Mermaid, HTML's language server, Markdown math, the Agents
window, tree-sitter and KaTeX are out. The patches apply in name order;
none builds on another's lines:

- `build-exclude-extensions.patch`: `VSCODE_EXCLUDE_EXTENSIONS` leaves
  built-in extensions out of the build, so the workbench's inlined list of
  them doesn't name files that aren't there.
- `chat-hidden-when-ai-disabled.patch`: chat's setup UI (the empty
  editor's "Open Chat", the status bar's chat button) stays hidden while
  `chat.disableAIFeatures` is on. On the web the account policy check
  otherwise shows it again at startup, with no chat agent behind it.
- `embedder-language-model.patch`: `languageModelProvider` in the
  workbench's options, a language model the page serves from the main thread
  for a vendor a built-in extension contributes. The workbench asks before
  each extension's first request, and the extension host lists models a
  provider outside it serves, which it otherwise leaves out.
- `extension-code-through-file-service.patch`: the web worker extension
  host fetches an extension's code from the URL `$asBrowserUri` gives it,
  which for a scheme only the file service reads (the runner's copy of an
  extension in `vscode-userdata:`) is now a data URL of the file, which an
  extension host on another origin can fetch, unlike a blob URL.
- `extension-host-own-origin.patch`: `webWorkerExtensionHostOrigin` in
  the workbench's options, an origin serving the workbench's files at the
  same paths, where the extension host frame runs instead of the workbench's
  origin. Its page takes the workbench as its parent only on the app's
  companion origin (below), by the sandbox's rule, which the app's build
  writes into it (`workbench/extension-host-page.ts`); its CSP lets it fetch
  data URLs. A local build (`ALTO_CODE_LOCAL=1`) also lets it reach the
  app's `http://<label>.localhost` origin.
- `extension-no-clipboard-read.patch`: extensions don't read the
  clipboard: `vscode.env.clipboard.readText()` returns `""` and `${CLIPBOARD}`
  in their snippets is empty, so the app's `clipboard-read` permission is
  only for the person's own Paste.
- `open-folder-confirm.patch`: opening a folder other than the window's
  asks first ("Open 'X'?"), since an extension can open one too
  (`vscode.openFolder`) and then reach its files through the store port.
- `rpc-error-code.patch`: an error that answers a call between the
  workbench and the extension host keeps its `code`, so a refused or failed
  model request reaches the extension as the LanguageModelError it was
  (NoPermissions, NotFound, Blocked).
- `webview-no-clipboard-read.patch`: webview frames get
  `clipboard-write` only, so the app's `clipboard-read` permission doesn't
  reach every extension's webview. Copy still works; so does pasting with the
  keyboard.
- `webview-own-origin-resources.patch`: a webview (the Markdown
  preview) loads files on the app's own origin, such as built-in extensions'
  media, through the workbench, since only the app's service worker has them
  and the webview's origin can't reach it. The extension host tells them apart
  by the origin the workbench's files come from (`_VSCODE_FILE_ROOT`), not its
  own.

The workspace lives on this device: a built-in extension
(`extensions/workspace-fs/`) is the file system for
`appos-device:` URIs, kept in the app origin's IndexedDB (`src/store.ts`),
where the workbench's secrets are too. It runs in the extension host, so it
makes its store calls on the page, over a port the page gives it
(`src/store-bridge.ts`), and the page answers only for the folder the window
opened (the Extension Development Host has a folder of its own): any
extension could take that port, and the window opens another folder only
once the person says so (`open-folder-confirm.patch`). The same extension finds files for
Quick Open (from their paths alone) and text for Search there
(`extensions/workspace-fs/search.ts`), through the
`fileSearchProvider2` and `textSearchProvider2` proposals, which the workbench
enables for it alone (`enabledExtensionProposedApi`; their typings are in
`src/vscode-dts/`). Extensions come from Open VSX (the
Visual Studio Marketplace's terms allow only Microsoft's products). Webviews
run on `https://<uuid>.vscode-cdn.net/stable/<commit>/…` for now; serving
them from Alto needs a wildcard origin and its own service worker.

The terminal is Linux: [unkernel](https://github.com/pithings/unkernel),
Linux compiled to WebAssembly, booting Alpine with git and Node.js, with no
network, from the app's own `linux/`. The page boots it at the first terminal, in a
Web Worker (`src/linux.ts`, `linux.json` names the image),
with the window's folder at `/workspace` (`src/terminal-fs.ts`, served to the
guest over 9p from the store), and each terminal is a login shell of its own
there. The built-in extension contributes the "Linux" terminal profile; its
terminals relay keys, output, size and close to the page over the store
port (`src/terminal.ts`, `src/options/store-port.ts`), so the guest reaches the
window's folder and nothing else, and the page tells the extension what the
guest changed, for the Explorer. With no process host on the web the workbench
never opens a default profile itself (Ctrl+` only shows the panel, and New
Terminal asks which profile), so the extension binds Ctrl+` (while there's no
terminal) and Ctrl+Shift+` to its New Linux Terminal. The kernel ships gzipped
in `linux/` (13.3 MB, 5.0 MB gzipped) next to its licenses (`LICENSE`, GPL-2.0, for
Linux and BusyBox; `LICENSE-MIT` for unkernel's SDK; `THIRD-PARTY.md`) and
`SOURCE.md`, which names the complete corresponding source and carries the
GPL-2.0 written offer (`linux/vite.ts` puts them there, from
`linux.json`). The offer names
`contact` from `linux.json` (contact@assistant-ui.com). `node apps/code/linux/source.ts apps/code/linux.json` downloads
that source, checked, into `apps/code/linux-source/<unkernel version>/`
(gitignored): the copy the offer is answered from. A copy of it
for the published image is kept as one tar in Alto's R2 bucket (`appos-blobs`,
`linux-source/code/<unkernel version>.tar`, put there with
`wrangler r2 object put`): keep one for every image that is published.
Bumping unkernel fails the build until its pins are updated. It
needs JSPI (Chrome and Edge 137 or later) and runs on one CPU, since the app's
frame isn't cross-origin isolated. Files keep no modes, so `chmod +x` doesn't
stick.

Linux and the editor share the folder's files as two programs share a disk: a
write counts from when it was made (`writeInto` in `src/store.ts` decides, in
one transaction; `src/terminal-fs.ts` has the rest):

| Who does what | What the file holds |
| --- | --- |
| A program appends, the editor saves before the append is in the store | Both, the append at the end (a disk would keep the save alone) |
| A program appends, the editor saves once it is in the store | The editor's save, as on a disk: with the append if the editor had loaded it |
| The editor saves, a program appends later | Both, the append at the file's real end |
| A program writes in the middle, the editor saves later | The editor's save |
| The editor saves, a program writes in the middle later | That write, made to the saved text |
| A program rewrites the whole file after the editor's save | The program's |
| The editor saves last, during a program's rewrite or after it | The editor's save |
| Deleted in the editor while a program has it open | It stays deleted; a program that opens the name makes a new file |
| Deleted and made again in the editor | The new file; the program's writes to the old one go nowhere |
| Renamed in the editor, or in another window | The program goes on in the renamed file |
| Made longer in the editor | Linux reads all of it, git's mapped reads included |

The editor loads what is stored while it has nothing unsaved. With unsaved text,
its save is refused ("The content of the file is newer") when the stored file is
newer than the one it loaded and has another size: the table then says what
Overwrite leaves.

What a program writes is in the store within a second, or at once when it syncs
or closes the file, as `echo x >> file` does.

The distro image is `linux/code.erofs` in the bundle: Alpine 3.24 aarch64
with git, Node.js and npm, built by `node apps/code/linux/image.ts apps/code/linux.json`
(`apps/code/linux/image.ts`, Docker on an arm64 host) into `public/linux/`
(gitignored) the way unkernel builds its own Alpine image. The kernel's worker
reads it a 1 MiB Range request at a time, through the app's service worker,
from either kind of bundle: a range-loaded one reads the image whole once,
checks it against its hash and answers each read from it, and a whole one
answers Range from the stored file. The build
also writes `code.packages.txt` beside the image (so in the bundle too), each package with its license and the
aports commit it was built from, and `SOURCE.md` and `node apps/code/linux/source.ts apps/code/linux.json`
take the GPL ones' source from it. What the guest changes outside `/workspace`
(installed packages, its home, npm's cache) is kept on a data disk in the app
origin's OPFS. One window holds it at a time; another boots without it and
says so in its terminal.

In the App Store, as "Code". Release: `pnpm app publish code`, signed by
the key Mint holds for it.
At 111 MiB the app goes to the App Store in parts (`pnpm app publish code`,
`packages/app-bundle/src/swbn/parts.ts`) and opens read by Range: the image is
downloaded whole the first time the guest reads it, then kept on the device. Build the
workbench (`node apps/code/workbench/build.ts`) and the image (`node apps/code/linux/image.ts apps/code/linux.json`)
first; both are gitignored, and the publish packs what is there. Alto's release job on the Mac mini builds
each before it publishes, again only when its source changed. A site's
embed (`@alto-os/shell`), the local dev relay (`alto push`) and `alto dev` take the
bundle whole.

Extensions, built-in ones too, run on the app's companion origin
(`<label>-companion.<suffix>`, `workers/sandbox/src/config.ts`), never the app's: the
workbench starts its extension host frame there
(`webWorkerExtensionHostOrigin`, `src/options/extension-host.ts`). That origin's service
worker serves the same verified bundle, at its own URLs and the app's, so the
extension host loads the workbench's worker and the built-in extensions as it
did on the app's origin, but its storage is its own: extensions can't read
the app origin's storage (the secrets, the sandbox's records) or change what
the app's origin serves, and they reach the workspace only through the store
port. The extension host page is the one page the manifest lets the
companion origin open (`alto.companion`). Off Alto's per-app origins (`pnpm app dev code`) the extension
host stays on the page's origin. The runner's Extension Development Host is a
frame of the app's page on the app's origin, which the sandbox lets run
(`workers/sandbox/src/frame-policy.ts`); its extensions run on the companion origin
too.

Embedded by a site (@alto-os/shell), the app opens a workspace the page sends
(`src/seed.ts`):

1. The app posts `{ type: "code:ready" }` to its parent.
2. The parent answers `{ type: "code:seed", version: 1, name, files,
   open?, run? }`: `name` a folder name, `files` an object of relative paths
   (`"src/index.ts"`) to contents (a string, UTF-8, or a `Uint8Array`), `open`
   paths from `files` to open, the first focused. Up to 5,000 files and
   32 MiB. `run`, a command the seed's `package.json` contributes
   (`contributes.commands`), starts debugging as F5 does once the workspace
   is open (`workbench.action.debug.start`) and runs that command in the
   Extension Development Host when it's up, once; any other command is
   refused, so the page can start the seed's own extension and nothing else.
3. The app writes the files into the workspace `name` on this device,
   replacing what's there only when the seed's files changed since they were
   last written there (so a reader's edits survive their next visit), opens
   it, and posts `{ type: "code:seeded" }`; or `{ type:
   "code:seed-failed", message }` for a seed it can't read or write, and
   for a second one (reload the frame to send another). A start that fails
   before `code:ready` (storage refused, say) posts `code:seed-failed` alone.

Only `window.parent` is heard, and anything else is ignored. In Alto each
of the app's files is a workspace of its own, "Workspace" in a folder named by
the file's id (`alto.liveFile()`), deleted with the file
(`alto.onLiveFileRemoved()`); a tab of its own opens "Workspace". Either
opens `?folder=` instead, which File > Open Recent sets (the web workbench has
no Open Folder without a remote); embedded, `?folder=` wins over the seed
until the page sends a seed this device doesn't hold yet.

Extensions get Alto's AI as a language model:
`vscode.lm.selectChatModels({ vendor: "appos" })` returns one model, "Alto"
(id `appos`), in any window of the app, and its `sendRequest` streams the
reply, text and tool calls both ways. A string in `sendRequest`'s
`modelOptions.model` goes to the shell as the model the extension asks for
(the runner's shim passes the extension's own model id, so
`anthropic("claude-opus-5-5")` asks for that model, which the Anthropic
provider serves), and a number in `modelOptions.maxOutputTokens` as the most
output it asks for (the shim passes the AI SDK's). The built-in extension only names the
vendor; the workbench serves the model from the page
(`languageModelProvider`, `embedder-language-model.patch`, `src/language-model.ts`), which makes
each call with @alto-os/sdk's `aiCall`, so nothing of Alto's AI reaches the
extension host. Calls spend the person's AI, so the workbench asks before
each extension's first request ("The extension 'X' wants to use the language
models provided by Alto") and remembers an Allow; after a refusal it asks again on the next request. Every extension shares
the extension host's realm, so the workbench knows which extension asks only
by the id the extension host claims, as in desktop VS Code. In Alto the
shell's provider answers; embedded, the site's `services.ai`. Its errors
arrive as `vscode.LanguageModelError`s: `not-configured` as NotFound,
`denied` as NoPermissions, `rate-limited` and `over-limit` as Blocked. A
workbench the page starts in a frame (the runner's Extension Development
Host) has no shell of its own, so its model makes its calls over a port the
page around it serves (`createAltoBridgePort()` and `bridgeCall()` in
`src/alto-bridge.ts`), from page to page.

F5 runs a web extension in the workspace with the `.vscode/launch.json`
desktop VS Code takes (`"type": "extensionHost"`,
`--extensionDevelopmentPath=${workspaceFolder}`, a `preLaunchTask`). Desktop
gets that from js-debug and npm, which have no browser builds; here a built-in
extension, the runner (`extensions/runner/`), contributes the
`extensionHost` debug type and an `npm: build` task:

- `npm: build` runs the `build` script in the workspace's package.json in the
  browser (`extensions/runner/build.ts`). Its `esbuild` commands run on esbuild-wasm,
  which reads the workspace, node_modules included, through a Node-style `fs`
  (`extensions/runner/wasm-fs.ts`), so it resolves packages as it does on a disk. Its
  `tailwindcss -i … -o …` commands run Tailwind's `compile()` on classes
  scanned from the workspace's source files (Tailwind's own scanner needs
  cross-origin isolation, which an embed doesn't have). The commands keep their
  flags, except that esbuild builds for the browser and `@ai-sdk/anthropic`
  and `@ai-sdk/openai` become a model over `vscode.lm` with the `appos` vendor
  (`extensions/runner/ai-sdk-shim.ts`), so the extension runs on Alto's AI with no
  key. The outputs' folder gets a `.build-hash`: a hash of the sources (the
  workspace less node_modules and the outputs), the dependencies' manifests
  and the runner itself, then the files the build wrote. A build whose hash
  still matches, with those files all there, is skipped. `$VAR`s in the script
  are an error, since nothing sets them. esbuild's wasm (14 MB) ships gzipped
  and loads with the first build.
- The debug type's inline adapter runs the extension without debugging. It
  copies the extension, less node_modules, into the runner's global storage
  with its `main` as its `browser` entry, and opens the copy in an Extension
  Development Host: this page again, in a frame over the editor
  (`?devhost=`, `src/devhost.ts`), with the same built-in extensions, a port
  from `createAltoBridgePort()` and `developmentOptions.extensions`. The copy
  is there because the dev host lists its extensions before any extension
  runs, so before the `appos-device:` file system does, while the user data
  store (`vscode-userdata:`) is the workbench's own. Restart reloads the dev
  host; Stop (Shift+F5) or its × closes it; its Editor button and the status
  bar's "Extension Development Host" switch between the two. It follows
  Alto's light or dark as the editor does, changes included. Its extension
  host's console shows in the Debug Console. `envFile` is ignored, with a
  notice.

To run an extension from your disk, such as the one the assistant-ui blog's
"Building VS Code Extensions with assistant-ui" builds, run `npm install` in
its folder, then drag everything in the folder, `node_modules` and `.vscode`
included (Cmd+Shift+. shows dot folders in Finder), onto the Explorer's
workspace folder. Code-OSS copies it into the workspace through the app's
file system, and F5 then builds it and opens the Extension Development Host.

The manifest declares `clipboard-read` (`alto.permissions`), so Paste in the
workbench's menus can read the clipboard once the person allows it; extensions
can't (`extension-no-clipboard-read.patch`). The first Paste of the person's (a
click or key behind it) that the browser refuses asks (`src/clipboard.ts`:
`alto.permissions.request("clipboard")`), and on a yes the app restarts
(`alto.restart()`) so its frame gets `allow="clipboard-read"`; then the
browser asks before the first read.

Try it locally: `node apps/code/workbench/build.ts`, then build for a local sandbox
(`ALTO_CODE_LOCAL=1`) and sign with a local key, since a `did:web`
resolves only once deployed:

```sh
node scripts/alto.mjs keygen ~/.config/alto/keys/code-local.pem   # prints its did:key
ALTO_CODE_LOCAL=1 ALTO_CODE_DID=<that did:key> pnpm exec vite build -c apps/code/vite.config.ts
node scripts/alto.mjs sign apps/code --key ~/.config/alto/keys/code-local.pem --no-build
```

and drop `apps/code.wbn` on a dev dashboard (`pnpm dev`, `pnpm sandbox`). A bundle installed whole like this
has no companion origin (`workers/sandbox/src/frame-policy.md`), so its extension host doesn't start: extensions
run only when the bundle is served from a URL.

Adding to the app takes a new file each time, not a line in a shared list:

- A built-in extension: a folder `apps/code/extensions/<name>/`, with a
  `package.json` whose `name` is the folder's, a `publisher` and `"browser":
  "./extension.js"`, and `extension.ts`, which the build makes that file from.
  The folder's other files that aren't TypeScript (`package.nls.json`, media)
  ship as they are, and an optional `assets.mts` exports files the build
  writes beside them (the runner's esbuild wasm). `apps/code/builtins.ts`
  collects the folders and fails the build on one that's malformed, and the
  workbench gets each at `/<name>`, with its `enabledApiProposals` enabled.
- A workbench option: a module `apps/code/src/options/<concern>.ts` whose
  default export makes its part of the options from the window's
  `OptionContext` (`src/options.ts`). Every module's part is merged: arrays
  concatenate, Maps and plain objects join (so two modules can each add
  `commands`, `messagePorts` or `configurationDefaults`), and two setting the
  same value fail naming it. A change to one concern stays in its module.
- A patch: `apps/code/workbench/patches/<topic>.patch`, named for what it
  does, then a line for it in the list above. They apply in name order, so a
  patch that builds on another's lines needs a name that sorts after it.
  Rerun `node apps/code/workbench/build.ts` to rebuild `public/vscode/`.
