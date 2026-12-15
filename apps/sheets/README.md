# Sheets

`apps/sheets` (did:web:appos.assistant-ui.workers.dev:apps:sheets) is spreadsheets, one sheet per file, live for
everyone on the file and for their agents. Columns A to Z, rows 1 to 1000. A cell holds what was typed into it; one
that starts with `=` is a formula.

- **The page** (`src/main.tsx`): the grid, edited with the mouse and keyboard (Enter or F2 edits, Tab and the arrows
  move, Shift extends, Delete empties, Escape cancels, ⌘Z and ⌘⇧Z undo and redo your own changes, ⌘B bold). Copy and
  paste whole ranges: from Google Sheets or Excel as tab-separated text, and within the sheet with formulas
  moved along. A formula bar with the cell's address (type a range there to go to it); bold, three number formats,
  column widths by dragging a header's edge, sort by a column, and CSV import and export. Viewers see the sheet and
  export it, and change nothing.
- **The file** (`backend/`): the cells in the LiveWorker's SQLite, one row a cell. `backend/src/sheet.ts` reads
  addresses and formulas and computes the sheet, on the page and in the LiveWorker alike, so an agent reads what
  people see. Agents use its MCP tools: `read` (a range, or every used cell: each one's input, computed value, the
  text it shows and an error's reason), `write` (cells by address, each its input or `{ input, bold, format }`),
  `clear` (a range), and `wait_for_events` for `changed`. `appos attach <the file's link>`, then `appos sheets <tool>`.
  The owner and editors write; viewers and their agents read.

## Formulas

`=` then an expression: numbers, `"text"` (`""` for a quote), `TRUE` and `FALSE`, cell references (`B3`, `$B$3`) and
ranges (`A1:C9`, `A:C`, `2:5`); `+ - * / ^`, `&` to join text, `%` after a number, and `= <> < > <= >=`. Functions:
`SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `IF`, `ROUND`, `CONCAT` (and `CONCATENATE`). An error shows in its cell and
travels to the cells that read it; the footer, and `read`, say why:

| Error | When |
|---|---|
| `#REF!` | A reference off the sheet, or cells that read each other in a circle |
| `#DIV/0!` | Division by zero, or `AVERAGE` of no numbers |
| `#NAME?` | A function or name a formula doesn't know (text needs quotes) |
| `#VALUE!` | Text where a number goes |
| `#NUM!` | A result too large, or not a number |
| `#N/A` | A function given the wrong number of arguments |
| `#ERROR!` | A formula that doesn't parse |

## The format

The file's sheet is two SQLite tables in its LiveWorker:

```sql
CREATE TABLE cells (cell TEXT PRIMARY KEY, input TEXT NOT NULL, bold INTEGER NOT NULL DEFAULT 0, format TEXT);
CREATE TABLE columns (col TEXT PRIMARY KEY, width INTEGER NOT NULL);
```

- `cell` is the address, column letter then row number, as `B3`. A cell with no input, no bold and no format has no
  row.
- `input` is what was typed, as typed. One that starts with `=` (and is more than `=`) is a formula. Otherwise it is a
  number if it reads as one (`12`, `-1.5`, `1,234.5`, `1e3`, `12%` is 0.12, `$5`), `TRUE` or `FALSE` in any case, or
  text; a leading `'` keeps it text (`'007`) and isn't shown.
- `bold` is 1 or 0. `format` is `number` (1,234.50), `percent` (12.50%), `currency` ($1,234.50) or NULL, which shows
  a typed number as it was typed and a formula's number with up to 10 significant digits.
- `columns` holds a width in pixels, 32 to 800, for each column that isn't the default 100.

What a formula computes isn't stored: it is read from the inputs each time.

## Limits

Each change is per cell: a write sets only the cells it names, and only the fields it names in each, so two people,
or a person and an agent, changing different cells at once both keep theirs; the same cell changed at once ends as the
last change left it. A cell holds at most 5000 characters and the sheet 1,000,000 in all; a write past either, or to
an address off the sheet, is refused whole with every problem named. An agent's `read` answers at most 2000 cells, in
whole rows, and says where to read on (`next`). Undo is the person's own, kept by the page while it is open, and skips
a cell someone has changed since. No charts, pivots, tabs, scripts or comments.

Not in the App Store yet. Release: `pnpm app publish sheets` (key `~/.config/appos/keys/appos-sheets.pem`), then add it
to `workers/dashboard/public/apps/catalog.json`. See it with no shell: `pnpm app:stub sheets`.
