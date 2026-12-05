# Build with agents

Agents can write appOS apps three ways: with tools on the appOS page (WebMCP), with the same tools over MCP, or by pushing a finished folder. A hosted appOS, such as the public demo, has only WebMCP. The MCP server and `appos push` need the dev server: run `pnpm dev` in the appOS repo.

## ChatGPT desktop (WebMCP)

1. Open your appOS in the ChatGPT desktop app's built-in browser.
2. Turn on Settings → Browser → Permissions → **Enable site tools**.
3. In a Work or Codex chat with that tab, ask for an app: "Make a pomodoro timer app in appOS". ChatGPT calls `create_dev_app` and `write_file`, and the Dev viewer reloads on every write.
4. Ask it to promote the app when it's done. It then shows on the home screen.

Chrome also exposes these tools with `chrome://flags/#enable-webmcp-testing`.

## MCP server (Codex, Claude Code, ChatGPT desktop)

The dev server offers the same tools at `$APPOS_URL/__appos/mcp` (streamable HTTP, bearer token). `APPOS_URL` is your dev dashboard, such as `http://localhost:10031`. Calls run in the newest open appOS tab, so keep one open. The token is in `.appos-token` in the repo and is printed when the dev server starts.

Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.appos]
url = "http://localhost:10031/__appos/mcp"
bearer_token_env_var = "APPOS_TOKEN"
```

Claude Code:

```sh
claude mcp add --transport http appos "$APPOS_URL/__appos/mcp" \
  --header "Authorization: Bearer $APPOS_TOKEN"
```

## Your workspace over MCP

One MCP server for all the files you give an agent, at your handle: `https://appos.assistant-ui.workers.dev/<handle>/mcp`.

```sh
claude mcp add --transport http appos https://appos.assistant-ui.workers.dev/<handle>/mcp
```

- The agent signs in through appOS the first time, and you allow it once, for your workspace. It reaches no file until you attach one to it (`POST /api/cloud/workspace/files` for now; there is no page for it yet).
- Each attached file's tools show up as `<file>.<tool>`, such as `friction.post` for a Harvest file named Friction. `list_files`, `describe` and `call` reach them by name, for clients that would rather not load every tool.
- Every call runs in that file as you, with your role there. Each file's Share sheet lists the agent; revoke it there to take that file away.
- Each tool's description starts with the file it comes from (`[friction] From the file "Friction" (Harvest) in your workspace.`). A file writes the rest, so attach only files whose tools you'd let your agent read.
- `GET https://…/<handle>/agent` tells a CLI where the server is: `{ "surface": "mcp", "mcp": "…/<handle>/mcp" }`.

## Documents

Markdown documents you and an agent both edit, such as specs. Each is a live file of the Markdown app in the appOS cloud: its link opens it in any appOS, and an open copy shows every write at once. The dev server runs these tools itself, so no appOS tab needs to be open: `list_documents`, `read_document`, `write_document`, `create_document`, `add_document`. The same calls are plain JSON at `$APPOS_URL/__appos/api/documents` with the same token.

```sh
H="Authorization: Bearer $APPOS_TOKEN"
curl -s -H "$H" $APPOS_URL/__appos/api/documents                       # list
curl -s -H "$H" -X POST $APPOS_URL/__appos/api/documents \
  -d '{"title":"Spec","markdown":"- first rule"}'                       # create
curl -s -H "$H" $APPOS_URL/__appos/api/documents/<id>                  # { markdown, rev }
curl -s -H "$H" -X PUT $APPOS_URL/__appos/api/documents/<id> \
  -d '{"markdown":"# Spec\n- two rules","baseRev":3}'                   # 409 if it changed
```

Write with the `rev` you read as `baseRev`. If someone changed the document since, the write is refused with 409 and the current text, so you merge instead of overwriting. To give an agent a document you made, use Copy link in Markdown and pass the link to `add_document` (or POST `{"link": …}`).

## Push a folder or bundle

```sh
pnpm appos push examples/todo          # in the appOS repo
node /tmp/appos.mjs push ./my-app      # anywhere, after the curl below
```

Folders with a `build` script are built first, then `dist/` is packed and signed with a key kept for that folder in `~/.config/appos/keys/`. The app's DID is that key's `did:key`, so pushing again updates the same app and keeps its data. The open dashboard installs it; with no dashboard open, the upload waits for the next one. To sign as your own domain, see [Signing and identity](02-signing.md).

## Watch a folder while it changes

```sh
pnpm appos dev examples/todo
```

`appos dev` builds and pushes the folder the way `push` does, to a dev slot of its own (`<folder>-dev`, or `--name`, signed with a separate dev key, so it has its own origin and data), and opens it in a tab of the open dashboard (or opens the dashboard in your browser). Then it watches the folder, ignoring `dist/`, `node_modules/` and dot-folders, and rebuilds and pushes after each burst of changes. Every dashboard tab with the app open reloads it. A failed build prints its error and appOS keeps the last good version. There is no hot module reloading: each change is a full rebuild and reload. `--no-open` skips opening it.

## Instructions for Codex or Claude Code

One agent with these tools is enough for a whole app: in our tests, splitting the work across agents or adding planner and reviewer passes cost more and did no better. Paste this into the agent, with your dashboard's URL:

```
You can build and install apps in my appOS at $APPOS_URL.

An appOS app is a static web app: an index.html at the root plus any
CSS, JS (ES modules), images and JSON. No server code. It runs on its own
sandbox origin, so it may use fetch, localStorage and IndexedDB. Use relative
or root paths (/main.js). For npm packages use an import map to
https://esm.sh, or build with Vite and push the dist/ folder.

To look like appOS's own apps, build the page with appos-ui
(packages/appos-ui in the appOS repo): React and Tailwind v4 with the
tokens, Geist type and components of nomOS and the Board, light and dark.
Import appos-ui/styles.css from the app's CSS.

To install or update an app from a folder:

  export APPOS_URL=<your appOS URL>
  export APPOS_TOKEN=<token from .appos-token in the appOS repo>
  curl -fsSL "$APPOS_URL/__appos/cli.mjs" -o /tmp/appos.mjs
  node /tmp/appos.mjs push ./my-app        # or a .wbn file

Pushing the same folder again updates the app in place: push signs it with
a key kept for that folder in ~/.config/appos/keys/, so it keeps its
did:key, origin and data. On the appOS machine itself,
`pnpm --dir ~/code/appos appos push ./my-app` works too. To publish an
app under a domain, see the Signing and identity page of the appOS docs.

To iterate live instead, use the appOS MCP server ($APPOS_URL/__appos/mcp,
header Authorization: Bearer $APPOS_TOKEN): create_dev_app, write_file,
open_app, get_app_logs to check for errors, then promote_dev_app to put it
on the home screen. The appOS page must be open in a browser for tools to run.

Build the whole app yourself, as one agent with these tools: don't split it
across parallel agents or add a separate planner or reviewer pass.
```

## Tools

<!-- appos:tools -->
