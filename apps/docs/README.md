# Docs

`apps/docs` (did:web:alto-os.com:apps:docs) is documents in blocks, one document per file, live for
everyone on the file and for their agents. A block is a paragraph, a heading, a to-do, a list item, a quote, a callout,
code, a table or a divider.

- **The page** (`src/main.tsx`): the Base design system's document editor, in its Alto look: the top bar (rename,
  the saved state, the outline, Share), the page of blocks ("/" for the block menu, a handle on each block, a toolbar on
  selected text) and the outline of its headings beside it where there is room.
- **Base** (`src/base/`): Docs' copy of the parts of Base (github.com/aiellie/base) it draws with, their icons and
  their styles. Base is an app that holds its components, not a package. `node apps/docs/base.mjs <a checkout of Base>`
  makes the copy again; nothing in `src/base` is edited by hand, and the script stops where something was. Its menus are UI SDK's (`@ui-sdk/react`), its icons
  Hugeicons. The look is light only.
- **The file** (`backend/`): the document in the LiveWorker's SQLite, a row per block. Every change is an edit that
  names blocks by id (`shared/doc.ts`): `put` whole blocks, `place` them after another, `remove` them. The page
  sends one as the person types, with what each block was before it, and shows it before the file answers: two people's
  words in one block both stay, and where both changed the same words both versions stand, one below the other, or in a table side by side in their cell.
  A move names the block’s last confirmed move and any moves still on their way from this page. Where somebody moved it since or changed the same setting, the file keeps the first change it received and makes the rest of the edit. Agents use its MCP tools: `read`, `edit` (the
  same edit), and `wait_for_events` for `changed`, raised once a second at most while people type.

Paste a flat Markdown list into an empty paragraph, with a heading over it (`#`, `##` or `###`) or none. Docs turns the
heading and each item into editable blocks. For example, this creates two to-dos with the first already checked.

```md
# Groceries

- [x] Coffee
- [ ] Bread
```

Bullets (`-`) and numbered lists (`1.`, `2.`, …) work too.
When checking for a list, Docs ignores one byte order mark (`U+FEFF`) at the start of the pasted text.
You can indent the heading by up to three spaces. If you use a tab or more than three spaces
before the opening `#` marks, Docs keeps the whole paste as plain text.
Use one or more spaces or tabs after the `#` marks. Docs keeps the spacing within the heading.
Docs drops closing `#` marks separated from the title by a space or tab, so `## C# ###` becomes `C#`.
Docs allows one blank line after the heading and one at the end of the list. Either can contain spaces
or tabs. A blank line between items keeps the whole paste as plain text.
For to-dos, put one to four spaces or tabs between `-` and the checkbox.
A space or tab inside the brackets means unchecked.
Use a space or tab before the item text. Docs recognizes LF, CRLF, CR and the Unicode
line and paragraph separators as line breaks. The caret stays in the paragraph below the list,
and Undo there takes the list out again. Other pastes keep the editor's usual plain-text behavior.

The empty paragraph counts toward the document's 2,000-block limit. If adding the items and optional
heading would exceed that limit, Docs pastes the Markdown as plain text in that paragraph.
The usual text limits still apply.

Select text in a to-do and press Enter. Docs removes the selection and moves the text after it to a new,
unchecked to-do. The first keeps its checked state, and the caret goes to the start of the new one.

In a code block, press Enter to start a new line or replace selected text with a line break.
Blank lines stay in the file, including those at the end of the block.

Cmd+Z or Ctrl+Z takes back what you did last, one step at a time until you reload: typing in any field, and adding,
duplicating, deleting, moving, ticking or restyling a block, splitting one with Enter, changing its kind, pasting a
list, or adding, moving or deleting a table row or column. Press Shift too to do it again.

Edits by others stay. If somebody changed the same kind, tick, style or place since, Undo leaves the document alone. An added block, or the lower half of a split one, stays once
somebody else has written in it, and so does an added row or column. So does any row or column somebody is writing in
just as you delete it.

Redo of a table change, and Undo after it, follow the same rules: what was written in other cells since stays, and a row
or column that was written in isn't taken out. Undo puts a deleted block after the nearest block above it that still
exists, or at the start if none remain.

Limits: the editor is Base's
light stand-in, so marks are on a whole block, and there are no links or nested lists yet. A document
holds 2000 blocks of 20,000 characters, and 2,000,000 characters in all; the page puts back an edit past a limit and
says why.

Pages took its place, so Explore doesn't offer Docs to anyone new (`workers/dashboard/unlisted-apps.ts`). Whoever has it keeps
it, with updates, and links to its files open for everyone. Release: `pnpm app publish docs` (Mint signs it), or by itself
once a change is on main. See it with no shell: `pnpm app:stub docs`.
