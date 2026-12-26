# Pages

`apps/pages` (did:web:alto-os.com:apps:pages, DID document
`workers/dashboard/public/apps/pages/did.json`) is a page of writing per file: a
title, an icon and a cover if it has them, and blocks in an order (paragraphs,
headings, lists, to-dos, quotes, callouts, code, math, tables, sandboxes and
dividers). The page lives in the file's LiveWorker (`backend/src`,
alto.actors.Pages), a row per block in its SQLite, and is live for everyone on
it through Statewire: two people's edits to different blocks both stay, and on
one block the later one wins. The editor is Lexical (`src/editor.ts`); a
block's words are inline Markdown (`backend/src/doc.ts` says how).

- **Subpages and links.** A page can be inside another (its `parent`), and a
  link can go to another of the person's pages (`page:<file id>`).
- **Comments** are beside the page, not in it (`src/comments.tsx`): about some
  words, which stay marked, in threads with replies and reactions.
- **Sandbox.** A sandbox block is a small web app in files. It is code the app
  doesn't trust, so it is drawn in a sandboxed frame inside `public/frame.html`
  (which says why there are two), with no script until the person presses Run.
- **The assistant** in the corner answers, writes and edits through
  `alto.LanguageModel` (`src/assistant.ts`), with the page's own read and edit
  tools.

Agents reach a file through its MCP server, at the file's address + `/mcp`
(`backend/src/host.ts`, `backend/src/tools.ts`): `read` answers the page and
its comments, `edit` changes it by block id, `comment` adds a comment or an
answer, and `resolve_comment` settles a thread. `changed` is raised when the
page or its comments change, once a second at most.

Run it with `pnpm app:stub pages`. Release: `pnpm app publish pages` has Mint
sign the next build and uploads it to the App Store.
