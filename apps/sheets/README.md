# Sheets

**One spreadsheet per Alto file, shared live with other people and their agents.** A sheet has columns A to Z and rows 1 to 1000. Find Sheets under **Write** in [Explore](https://alto-os.com/explore).

## Try it locally

Run `pnpm app:stub sheets`. Open the printed URL in a second tab with `?role=editor` or `?role=viewer`. The stub uses in-memory SQLite and forgets the sheet when it stops.

Enter `3` in B2, `4` in C2 and `=B2*C2` in D2. Select D2 and choose **Number format** → **Currency**. The cell shows `$12.00`. Change B2 in the other tab to recalculate both views.

Build with `pnpm exec vite build -c apps/sheets/vite.config.ts`. Run `node scripts/check-app-load.mjs sheets` to check the built page in a local shell frame and start its LiveWorker in workerd.

## Edit a sheet

- Type to replace the active cell. Enter or F2 edits it. Tab and the arrow keys move, Shift extends the selection, Delete clears inputs and Escape cancels an edit. Type a range in the address box to select it.
- While you type a formula, click a cell to put its address in after `=`, an operator, `(` or a comma, or drag for a range. Clicking again replaces that reference until you type. This works with a mouse; a tap on a touch screen ends the edit.
- Use ⌘B for bold, the format menu for numbers, percentages or currency, and a column header's edge to resize it.
- The rows menu inserts as many rows as are selected, above or below the selection, or deletes the selected rows. The cells below move, and formula references follow the cells they name, whether or not they use `$`. A range grows when rows are inserted inside it and shrinks when some of its rows are deleted. A reference to a deleted cell becomes `#REF!`. An insert that would push cells past row 1000 is refused. Undo restores the rows.
- Sort moves whole rows of the table, so each row stays together. The table spans the columns next to the selection that have something in the sorted rows, up to an empty column on each side. Whole rows selected by their numbers use the full width. Sort uses the selected rows, or with one cell selected, the table's rows below row 1. In that case, rows at the end whose formulas add up the rows above, such as `=SUM(B2:B9)`, stay in place. The menu names the range that moves.
- Copy and paste ranges as tab-separated text. When the clipboard retains this page's copy marker, a paste within the sheet carries formatting and shifts relative formula references. A cut keeps the references as written. Plain text from elsewhere stays plain input. As in the CSV export, copied text that starts with `=`, `+`, `-` or `@` gets a leading `'`, so it stays text when pasted into Excel or Google Sheets.
- Open the file menu to import CSV at the selection or export displayed values. A final quoted empty field (`""`) clears the input. A trailing newline adds no row. A missing closing quote reports the row where the field opened and imports nothing. On export, text that starts with `=`, `+`, `-` or `@` gets a leading `'`, so Excel or Google Sheets keeps it as text rather than running it as a formula. Numbers such as `-5` are unchanged.
- Owners and editors can write. Viewers can read and export. An unchanged edit leaves another person's update alone. If two people write the same field, the last write wins.
- ⌘Z and ⌘⇧Z undo and redo your own changes while the page is open. Undo skips cells that have since changed. Redo only affects cells actually undone. If a newer edit arrives during either command, the worker refuses the stale change.

## Agent tools

The page and the worker use the same formula engine in `shared/sheet.ts`. Agents have the same access as the person they act for. With a hosted file, use `alto attach <file-link>` followed by `alto sheets <tool>`.

| Tool | What it does |
|---|---|
| `read` | Returns the inputs and computed values of used cells, including display formatting and error reasons. An optional `range` narrows the result. Follow `next` for the rest after at most 2000 cells, in whole rows. |
| `write` | Changes only the named cells and fields. For example, `{"cells":{"B2":3,"C2":4,"D2":{"input":"=B2*C2","format":"currency"}}}` makes D2 show `$12.00`. |
| `clear` | Empties inputs and formatting in a range such as `{"range":"A2:D5"}`. |
| `insert_rows` | Inserts `count` empty rows (default 1) before `row`, for example `{"row":3,"count":2}`. The cells below move down, and formula references follow them. |
| `delete_rows` | Deletes `count` rows (default 1) from `row`, along with their cells. The cells below move up. A reference to a deleted cell becomes `#REF!`. |
| `wait_for_events` | Waits for `changed`, which reports the bounds and count of changed cells. |

## Formulas

Start with `=`. Use numbers, `"text"`, `TRUE`, `FALSE`, references (`B3`, `$B$3`) and ranges (`A1:C9`, `A:C`, `2:5`). Use `+ - * / ^` for arithmetic, `&` to join text, `%` after a number and `= <> < > <= >=` to compare values.

Functions include `SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `SUMIF`, `COUNTIF`, `IF`, `AND`, `OR`, `NOT`, `ABS`, `ROUND`, `CONCAT` and `CONCATENATE`. Only the selected branch of `IF` contributes dependencies. In B1, `=IF(FALSE,B1,42)` gives `42` and `=IF(TRUE,B1,42)` gives `#REF!`.

`SUMIF` and `COUNTIF` take a criterion of up to 255 characters. It is either a value (`5`, `"done"`, `TRUE`) or text that starts with `=`, `<>`, `<`, `>`, `<=` or `>=` (`">10"`, `"<>done"`). Text matches regardless of case. `*` matches any characters, `?` matches one, and `~*` and `~?` match the characters themselves. `""` matches empty cells and `"<>"` matches the rest. `=SUMIF(A2:A9,"Tea*",B2:B9)` adds the B values on rows whose A starts with Tea.

One calculation does at most 2,000,000 steps: one for each cell a function reads in a range, and one for each formula found in a range. After that, the formulas not yet calculated show `#CALC!`. A function over the same range, such as `=SUM(A:F)` in many cells, is calculated once and costs its range only once.

The footer and `read` explain formula errors.

| Error | When |
|---|---|
| `#REF!` | A reference outside the sheet or a circular reference |
| `#DIV/0!` | Division by zero or an average with no numbers |
| `#NAME?` | An unknown function or name |
| `#VALUE!` | Text where a number goes or a text result over 5000 characters |
| `#NUM!` | A calculation outside the finite numeric range |
| `#N/A` | The wrong number of arguments |
| `#ERROR!` | Invalid syntax or a formula nested more than 256 levels deep |
| `#CALC!` | The sheet's formulas read more than 2,000,000 cells in one calculation; read smaller ranges |

## File format and limits

The LiveWorker keeps two tables in SQLite.

```sql
CREATE TABLE cells (cell TEXT PRIMARY KEY, input TEXT NOT NULL, bold INTEGER NOT NULL DEFAULT 0, format TEXT);
CREATE TABLE columns (col TEXT PRIMARY KEY, width INTEGER NOT NULL);
```

- `cell` is an address such as `B3`. A cell with no input or formatting has no row. Formulas recalculate from their inputs.
- `input` preserves what was typed. A leading `=` followed by an expression marks a formula. Other inputs are numbers (`12`, `-1.5`, `1,234.5`, `1e3`, `12%`, `$5`), booleans or text. A leading apostrophe keeps `'007` as the text `007`.
- `bold` is 1 or 0. `format` is `number`, `percent`, `currency` or NULL. Two-decimal formats round ties away from zero, like `ROUND`. Currency displays `2.675` as `$2.68` and formulas still use `2.675`. Very large percentages use scientific notation.
- `columns` holds widths in pixels from 32 to 800. A column starts at 100.
- A cell input holds up to 5000 characters and a sheet up to 1,000,000 input characters. A write with an invalid address or an input over either limit is refused in full. CSV imports accept files up to 5 MB.

Sheets has no charts, pivots, additional tabs, scripts or comments.
