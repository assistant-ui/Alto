# Docs

`apps/docs` (did:web:alto-os.com:apps:docs) is documents in blocks, one document per file, live for
everyone on the file and for their agents. A block is a paragraph, a heading, a to-do, a list item, a quote, a callout,
code, a table or a divider.

- **The page** (`src/main.tsx`): the Base design system's document editor, in its Alto look: the top bar (rename,
  the saved state, the outline, Share), the page of blocks ("/" for the block menu, a handle on each block, a toolbar on
  selected text) and the outline of its headings beside it where there is room.
- **Base** (`src/base/`): Docs' copy of the parts of Base (github.com/aiellie/base) it draws with, their icons and
  their styles. Base is an app that holds its components, not a package. `node apps/docs/base.mjs <a checkout of Base>`
  makes the copy again; nothing in `src/base` is edited by hand. Its menus are UI SDK's (`@ui-sdk/react`), its icons
  Hugeicons. The look is light only.
- **The file** (`backend/`): the document in the LiveWorker's SQLite, a row per block. Every change is an edit that
  names blocks by id (`backend/src/doc.ts`): `put` whole blocks, `place` them after another, `remove` them. The page
  sends one as the person types and shows it before the file answers. Agents use its MCP tools: `read`, `edit` (the
  same edit), and `wait_for_events` for `changed`, raised once a second at most.

Paste a Markdown heading, a blank line and a flat list into an empty paragraph. Docs turns the heading and
each item into editable blocks. For example, this creates two to-dos with the first already checked.

```md
# Groceries

- [x] Coffee
- [ ] Bread
```

Bullets (`- `) and numbered lists (`1.`, `2.`, …) work too. The caret stays in the paragraph below the list,
and Undo there takes the list out again. Other pastes keep the editor's usual plain-text behavior.

Limits: two people's edits to different blocks both stay; on one block the last one wins, whole. The editor is Base's
light stand-in, so marks are on a whole block, and there are no links or nested lists yet. A document
holds 2000 blocks of 20,000 characters, and 2,000,000 characters in all; the page puts back an edit past a limit and
says why.

Not in the App Store yet. Release: `pnpm app publish docs` (Mint signs it), then add it to
`workers/dashboard/public/apps/catalog.json`. See it with no shell: `pnpm app:stub docs`.
