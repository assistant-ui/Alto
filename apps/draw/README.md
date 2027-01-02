# Draw

`apps/draw` is shared whiteboards: freehand strokes, live for everyone on the board and for their agents. Owners and
editors draw; viewers watch.

- **Boards** are files (`alto.extension`): Draw opens on Alto's start page, where a board is picked or made.
- **The page** (`src/app.tsx`): a canvas, seven colors, three pen sizes, Undo (your last stroke, also ⌘Z) and Clear (everyone's). When two fingers land together to zoom, no finger draws until every finger has lifted, even if a third lands or one lifts and comes back. A pen put down after a hand takes over from it. A palm that lands 300 ms or more into a stroke can stay on the board while you draw more strokes.
- **The board** (`backend/index.ts`): finished strokes in the LiveWorker's SQLite, oldest first. Agents use its MCP
  tools at the board's address + `/mcp`:
  - `list_strokes { from? }`: a page of strokes (about 256 KB); pass `next` as `from` for the rest.
  - `add_stroke { points, color?, size? }`: draws one stroke as the person you act for, and answers its id.
  - `undo {}`: removes that person's newest stroke, theirs from the page too, and answers its id.

  There's no clear tool, since Clear can't be undone.

A stroke (`shared/board.ts`) is `{ id, color, size, points, by }`:

- `points`: flat `[x0, y0, x1, y1, ...]`, 2 to 4000 numbers, in board widths from the top left. x 0 is the left edge,
  1 the right, and y grows down in the same unit. Each is from -0.5 to 10; the page zooms out to show every stroke.
- `color`: one of `#111111`, `#e5484d`, `#f76b15`, `#ffc53d`, `#30a46c`, `#0090ff`, `#8e4ec6`.
- `size`: the line's width in board widths, one of `0.004`, `0.009`, `0.018`.
- `by`: the user who drew it, set by the board.

A board holds 5000 strokes. See it with no shell: `pnpm app:stub draw`.
