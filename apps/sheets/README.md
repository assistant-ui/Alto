# Sheets

**One spreadsheet per Alto file, shared live with other people and their agents.** A sheet has columns A to Z and rows 1 to 1000. Find Sheets under **Studio** in [Explore](https://alto-os.com/explore).

## Try it locally

Run `pnpm app:stub sheets`. Open the printed URL in a second tab with `?role=editor` or `?role=viewer`. The stub uses in-memory SQLite and forgets the sheet when it stops.

Enter `3` in B2, `4` in C2 and `=B2*C2` in D2. Select D2 and choose **Number format** → **Currency**. The cell shows `$12.00`. Change B2 in the other tab to recalculate both views.

Build with `pnpm exec vite build -c apps/sheets/vite.config.ts`. Run `node scripts/check-app-load.mjs sheets` to check the built page in a local shell frame and start its LiveWorker in workerd.

## Edit a sheet

- Type to replace the active cell. Enter or F2 edits it. Enter while typing saves and goes down a row. After a row filled with Tab, Enter goes to the next row in the column where the row began, so a table can be typed row by row. Tab and the arrow keys move, Shift extends the selection, Delete clears inputs and Escape cancels an edit. Type a range in the address box to select it.
- Dictation, the emoji picker, input methods (Japanese, Chinese) and accents typed with a dead key go into the selected cell as typing does: the first text replaces the cell, and Enter saves it all as one step to undo. On a touch screen, tap the selected cell once more to open it first; a single tap only selects, without the keyboard.
- While you type a formula, click a cell to put its address in after `=`, an operator, `(` or a comma, or drag for a range. A column's letter or a row's number puts in all of it, such as `B:B`. A click that would take in the formula's own cell puts nothing in; a drag over it does. Clicking again replaces that reference until you type. On a touch screen, tap them. If someone inserts or deletes rows meanwhile, the references in it follow their cells, as long as the row you type in is still there and the sheet still knows every row move since. With the caret in one or right behind it, where more of its number may come, they follow once the caret leaves it or you save. One with an end of the selection inside it isn't changed while you edit it.
- An amount typed or pasted with `$`, `₩`, `€`, `£` or `¥` before it is a number: `₩1,000` and `₩2,000` add up to 3000. So is one in the wide digits and signs of a Japanese or Chinese keyboard: `￥１，２００` shows as `¥1,200`. It may also stand behind the number, with or without a space, as most of Europe writes it: `5,00 €`, `1.200,50 €`, `12 kr`. `R$`, `CHF`, `kr`, `zł` and `Kč` are read on either side. An amount with a currency may have a decimal comma, and points, spaces or apostrophes between its thousands. It shows as typed, including the thin space in `1 234,50 €`. After its only point or comma, three digits are thousands: `1.200 €` is 1200, but `€1.200` is 1.2. `5 €/m²` and `kr` stay text. Sheets converts nothing, so amounts in different currencies add up as plain numbers. The Currency format keeps the sign the amount was typed with. It shows `1,200.50 €` for `1.200,50 €`. A formula in the Currency format takes the sign of the cells it reads: a total of `€` amounts shows `€`. Where they have different signs it shows none, and where none has one, dollars.
- Use ⌘B for bold, the format menu for numbers, percentages or currency, and a column header's edge to resize it.
- A narrow column shows fewer digits in scientific notation to keep the exponent visible. Other numbers lose decimals, with an ellipsis. Where whole digits, the exponent, a percent sign or a currency behind the number (`5,00 €`) would be cut, the cell shows `###`. Copy and CSV export keep the full formatted number.
- **Try numbers** in the bar shows what a number does to the results. Select one or a few cells with numbers first, such as an interest rate and a term: each gets a slider, and the results that depend on them stand below with the change. The sheet recalculates as you drag. The number, the slider's ends and its step can be typed under **⋯**. Select another cell while the panel is open to add its number, or to follow its formula. Viewers can try numbers too.
  - Trying changes nothing in the file, and only you see it. **Keep** writes the numbers as one edit, which one Undo takes back. **Back**, closing the panel or leaving the page forgets them. Copy, cut, sort and Export CSV go by the sheet's own numbers, not the tried ones.
  - The panel closes once the file has the numbers. If the file refuses them, it stays with your numbers in it and says why, and Keep can be pressed again. Offline, Keep waits with your other changes and goes out when the page is connected again; the numbers come back to the panel if they are refused then.
  - If somebody else changes a cell you are trying, your number stays on your page, a line says what the sheet has now, and Keep writes over it. A slider you haven't moved follows its cell. The change beside each result is always against the sheet as it is now.
  - For an unformatted result, the change uses the decimal places that fit in 15 significant digits of the larger amount. A move from `1234` to `1234.1` shows `+0.1`.
  - What you type into such a cell yourself is an ordinary edit, and its slider goes there. If the cell is deleted or sorted, or no longer holds a plain number, the panel says so and Keep leaves it out.
- The rows menu inserts as many rows as are selected, above or below the selection, or deletes the selected rows. With a column selected, those are all the rows of the sheet: the menu then says **Delete everything**, and how many cells that is. The cells below move, and formula references follow the cells they name, whether or not they use `$`. A range grows when rows are inserted inside it and shrinks when some of its rows are deleted. A reference to a deleted cell becomes `#REF!`. An insert that would push cells past row 1000 is refused. The open menu closes if somebody else deletes or sorts one of its rows, or inserts a row between them. So do the number format menu and, with several rows selected, the sort menu. Without a menu open, what you do next with such a selection isn't done to the rows now in its place, not even a key that moves it: the footer says so, until you click a cell or press Escape.
  - Insert a row above a block of totals and each range ending just above the new row takes it in. With `=SUM(B2:B4)` in B5 and `=SUM(C2:C4)` in B6, insert a row above row 5. The totals move to B6 and B7 and read `B2:B5` and `C2:C5`. The block ends at the first row without such a total, whatever the function. Undo takes the rows and the ranges back together.
- Sort moves whole rows of the table, so each row stays together. The table spans the columns next to the selection that have something in the sorted rows, up to an empty column on each side. Whole rows selected by their numbers use the full width. Sort uses the selected rows, or with one cell selected, the table's rows below row 1. For a list without a header, take the tick off **Row 1 is a header** in the menu, and row 1 is sorted too. With one cell selected, the totals stay in place: the first row whose formula adds up the rows above from the first data row on, such as `=SUM(B2:B9)` or `=B2+B3+B4`, and every row under it, such as a tax, a grand total or a note. A formula filled down a column, in two rows that follow each other or more, is data and no total, and so is one that reads only a list beside the table. The menu says which rows stay, and **Sort the totals too** takes them in. The menu names the range that moves.
- Copy and paste ranges as tab-separated text. A copy of more than one cell is an HTML table too, so Pages and other editors paste it as a table. Pasted into a selection that a copied block fits a whole number of times, the block fills all of it: copy `F2:G2`, select `F3:G6` and paste. Into whole columns, and after a cut, a block goes in once. When the clipboard retains this page's copy marker, a paste within the sheet carries formatting and shifts relative formula references. A cut keeps its references. When rows were inserted or deleted since, all references of a cut and the rows fixed with `$` in a copy follow the cells they name. In a block pasted in the rows it was copied from, `A$1` keeps reading the block's own cell, and so does `$A$1` if the columns are the same too.
- Open the file menu to import CSV at the selection or export formatted values. When you paste text or import CSV, missing fields at the end of a row leave cells unchanged. Empty fields, including `""` and the field after a trailing separator, clear inputs. A trailing newline adds no row. CSV imports ignore spaces and tabs between a closing quote and the next comma, line break or end of file. If a closing quote is missing or followed by stray text (`"abc"x,23`), Sheets reports the row where the field opened and imports nothing.
- Copy and paste keep a leading `U+FEFF` in text. CSV export starts with a UTF-8 byte order mark, so Excel reads its letters right. CSV import skips it and keeps `U+FEFF` inside a quoted field.
- A Markdown table in pasted text goes into cells of its own: a line of headings with bars, a line of dashes for as many columns, and the lines with bars after it. The line of dashes is left out, `\|` becomes `|`, `\\` becomes `\`, `<br>` a line break, and other marks such as `**` stay. The text around it stays one cell a line.
- A number in an accounting format is pasted and imported as that number: `(1,234.50)` as `-1,234.50`, `$ (5.00)` as `-$5.00`, and its zero, `$ -` or `$-`, as `$0`. So are `- 5,00 €` and `(5,00 €)` as `-5,00 €`, and `- €` as `0 €`. `- $ 5.00` becomes `-$5.00` and `- CHF 25` becomes `-CHF 25`, while `- 5` stays text. Sheets ignores spaces just inside the parentheses, so `( $1,234.50 )` becomes `-$1,234.50`. Typed, such an amount is read the same way if it has a currency.
- CSV import reads UTF-8, and UTF-16 that starts with its byte order mark. A file in another encoding isn't imported: save it as **CSV UTF-8** in Excel first.
- CSV import splits a file at commas, semicolons, tabs or bars (`|`), and Preview at the same: at the mark that gives the most rows the same number of columns, two or more, or at commas if none parts more than half of them. A title line above the table decides nothing, and marks in quoted fields don't count. A heading over nothing but amounts such as `5,00` is one column.
- Where the comma is the decimal sign, Excel separates a CSV's columns with semicolons.
  - Each column of such a file has its own decimal sign, and so has each in a file split at tabs or bars that has a decimal comma somewhere. If a field can only be a number with a decimal comma, such as `4,50` or `1.234,56`, and none in its column can only be one with a decimal point, such as `4.50`, the column is read that way: `1.500` is 1,500. So is a column that could be either, if another has the comma. That also goes by text such as `4,50`, and for a part number such as `1.200.300`. A line under the sheet says so. A number with more than 15 digits before the comma, which would lose some, stays text.
  - Otherwise a number that could be either, such as `1,500` or `1.500`, stays text. Where its column has a decimal point and no decimal comma, or another column does and none has a decimal comma, `1.500` is still 1.5. Preview goes by the same rule.
  - Amounts with their currency behind go by the column too: in one with a decimal comma `1,459 €` is `1.4590 €`, with a fourth decimal because `1.459 €` would be 1459. Where nothing decides, `1.200 €` is 1200.
- Copy, paste, CSV import and CSV export keep ordinary leading apostrophes as written. For example, `'tis` keeps one and `''tis` keeps both, even in an older CSV where Sheets doubled the first apostrophe.
  - To keep other spreadsheets from running text as a formula, copy and CSV export add one apostrophe if the first character after any leading apostrophes is `=`, `+`, `-`, `@`, one of their full-width forms (`＝`, `＋`, `－`, `＠`), a tab, a carriage return or a line feed. CSV import and plain-text paste consume just that extra apostrophe. For example, the text `'=A1` goes out as `''=A1` and comes back as `'=A1`. Numbers such as `-5` stay numbers.
  - CSV export separates columns with commas, and quotes fields that contain a tab, a semicolon or a bar, as Sheets and other spreadsheets split at those too. Where the comma is the decimal sign, Excel splits an opened CSV at semicolons only. There, bring the file in with **Data** → **From Text/CSV** and choose the comma, so the columns stay as they are.
- Owners and editors can write. Viewers can read and export. An unchanged edit leaves another person's update alone. If two people write the same field, the last write wins. An agent only replaces what it has read.
- ⌘Z and ⌘⇧Z undo and redo your own changes while the page is open. Each one waits for the file's answer to the one before, so two quick presses undo two steps in order. A step leaves its list when the file has accepted it. If the file refuses a sort or a row step because of what happened since (the rows were changed, or can't be found any more), it would refuse it every time: the step is taken off the list, the footer says so, and the next press reaches the step before it. After any other refusal the step stays where it was and the footer says why. Presses already waiting leave that step alone. Press again to retry it on the current sheet.
  - A press is for the change it finds as you press it. If you press Undo before the file answers an edit and it then refuses the edit, that Undo does nothing, and earlier edits stay.
  - If you press Redo before the file answers Undo, Redo waits for that answer. If the file refuses the Undo, its Redo does nothing. Earlier changes stay on the redo list. With two quick Undos followed by two Redos, the first Redo goes with the second Undo and the second Redo with the first.
  - Extra presses of Undo when the list is empty do nothing. If you make one edit and quickly press Undo, Undo, Redo, the edit comes back.
  - Say you undo your only edit, then make another and press Undo and Redo before the file answers. If the file refuses the new edit, the first stays undone. Press Redo again to bring it back.
  - A column's new width is undone like any other change. If somebody resized the column since, it is left as it is.
  - A cell edit, paste or clear is undone cell by cell. Its cells and its formulas' references follow rows inserted or deleted since. A cell that somebody changed since, or whose row was deleted or sorted, is left as it is. When no cell is left to replay, the step is dropped and the footer says so.
  - Inserted rows are undone by deleting them, only while they are still empty and no formula would turn to `#REF!`.
  - Deleted rows are undone by one command: the rows, their cells and the formulas that read them come back together, between the rows they were between, also when other rows moved meanwhile. A formula that read a deleted row reads it again if it is still as the delete left it.
  - Redo deletes restored rows only if their cells and formatting still match, and no formula written since would turn to `#REF!`. Otherwise Sheets keeps the rows and skips that redo step.
  - A sort is undone whole or not at all: only while every cell in its rows is as the sort left it, even outside the table. Rows inserted or deleted above it don't matter. A sort that was undone isn't on the redo list. Sort again from the menu.
  - A delete or a sort that was undone counts as if it never happened: older steps, an edit left open and an agent's later write still find their cells. One case is different. When two deletes at the same place are undone in the order they were made, not the latest first, all rows and cells come back, but those rows can come back in a different order next to each other, and steps from before the first delete no longer follow the rows of the second.
  - Rows inserted while the row they aim at is deleted, and somebody's undo brings another row back at that place in the same moment, can land one row lower than meant.
  - A formula that is on its way to the file while somebody deletes a row it reads is written as `#REF!`, also when that delete is undone afterwards, and your own undo then leaves that cell as it is. Type the formula again.
  - After dozens of row moves by several people whose changes cross on the way, a formula that read a deleted row can stay `#REF!` when that delete is undone much later, and an old cell edit can be past undoing. One person, or two taking turns, don't meet this.

## Rows that move

A change names its cells by address, as its sender saw the sheet. Rows inserted, deleted or sorted in between put other cells at those addresses. So the file counts every row move, also one that changes no cell, in the same step as it changes the cells. A change says which count it saw. The file then makes it where those cells are now, moves the references in its formulas the same way, or refuses it with a sentence when it can't: the row was deleted or sorted, or more than 256 moves have passed. Every command answers the new count. A page shows its own cell changes at once, but rows move on it only when the file has moved them, so the count a page names is always one the file had. After you insert or delete rows, the selection goes to them when the file answers, usually within a tenth of a second; after a sort it stays where it is. What you do in the grid in that moment (keys, clicks, the menus) waits and is then done in order, as if done after the rows arrived. So two quick sorts are both made. A click on a row that the sort moved, or a row change for it, isn't done, nor what follows it, and the footer says so. A copy, a cut, a paste or a CSV import in that moment isn't done, and the footer says so. If the file refuses the row move, or doesn't answer within 5 seconds, what waited is dropped and the footer says so. That row change may still be made once the file answers, also after a time offline, so the next one waits for it again.

## Agent tools

The page and the worker use the same formula engine in `shared/sheet.ts`. Agents have the same access as the person they act for. With a hosted file, use `alto attach <file-link>` followed by `alto sheets <tool>`.

| Tool | What it does |
|---|---|
| `read` | Returns the inputs and computed values of used cells, including display formatting and error reasons, and `moves`, the count of row moves. An optional `range` narrows the result. Follow `next` for the rest after at most 2000 cells, in whole rows. `rev` stands for the cells the answer shows. |
| `write` | Changes only the named cells and fields. For example, `{"cells":{"B2":3,"C2":4,"D2":{"input":"=B2*C2","format":"currency"}}}` makes D2 show `$12.00`. A formula that shows an error is written all the same. `errors` in the answer then says why, by address, for the first 20 formulas in the named cells that show one, and `more` whether some are left out. |
| `clear` | Empties inputs and formatting in a range such as `{"range":"A2:D5","rev":"…"}`. |
| `insert_rows` | Inserts `count` empty rows (default 1) before `row`, for example `{"row":3,"count":2}`. The cells below move down, and formula references follow them. Starting at the first row below the new rows, totals of any range ending just above the new rows include them. The first row without such a total ends the block. |
| `delete_rows` | Deletes `count` rows (default 1) from `row`, along with their cells. The cells below move up. A reference to a deleted cell becomes `#REF!`. |
| `was` (on `write`), `rev` (on `clear` and `delete_rows`) | What the agent read where its change takes something away. `write` names the input it read in each cell it replaces: `{"cells":{"B1":"Vegan (table 5)"},"was":{"B1":"Vegan"}}`. `clear` and `delete_rows` pass the `rev` of each `read` that showed those cells, with spaces between. If it is missing, or no longer true, nothing is done, and the refusal says what is there now. Empty cells, and `bold` or `format` alone, need neither. |
| `moves` (optional, on `write`, `clear`, `insert_rows` and `delete_rows`) | Pass the `moves` of the `read` that the addresses are from, for example `{"cells":{"B7":12},"moves":3}`. If people moved rows since, the change is made where your cells are now, or refused with a sentence if they can't be followed. Then read again. Without it, the change is made at the addresses as they are when it arrives. Keep passing it with those addresses until you read again. `write` and `clear` answer it back. `insert_rows` and `delete_rows` answer the count after them, which goes with the rows as they are then, such as the new ones. |
| `wait_for_events` | Waits for `changed`, which reports the bounds and count of changed cells. |

## Formulas

Start with `=`. Use numbers, `"text"`, `TRUE`, `FALSE`, references (`B3`, `$B$3`) and ranges (`A1:C9`, `A:C`, `2:5`). Use `+ - * / ^` for arithmetic, `&` to join text, `%` after a number and `= <> < > <= >=` to compare values.

Two numbers below 1e15 are equal when they agree to 15 significant digits, so `=0.1+0.2=0.3` gives `TRUE`. From 1e15 on, all digits count, which keeps whole numbers of up to 9007199254740991 apart. Number criteria in `SUMIF` and `COUNTIF` compare the same way. `ROUND`, `ROUNDUP`, `ROUNDDOWN` and the two-decimal formats go by those 15 digits too, unless they keep 15 or more: `=ROUND(8.5*1.15,2)` gives `9.78` and `=ROUNDUP(0.1+0.2,1)` gives `0.3`.

Unformatted formula results and numbers joined by `&`, `CONCAT` and `CONCATENATE` keep every digit of whole numbers from `-9007199254740991` to `9007199254740991`. Other numbers round to 15 significant digits even above 1e15, unless that would overflow. With `12345678901.25` in A1, both `=A1` and `=A1&""` give `12345678901.25`. Both `=1.1*1.1*1e15` and `=CONCAT(1.1*1.1*1e15)` give `1210000000000000`.

Sheets applies `%` to the number you type before rounding it. Both `1e310%` and `=1e310%` give `1e308`. `=2e310%` is still too large and gives `#NUM!`.

Functions include `SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `SUMIF`, `COUNTIF`, `IF`, `AND`, `OR`, `NOT`, `ABS`, `ROUND`, `ROUNDUP`, `ROUNDDOWN`, `NPV`, `IRR`, `PMT`, `CONCAT` and `CONCATENATE`. Only the selected branch of `IF` contributes dependencies. In B1, `=IF(FALSE,B1,42)` gives `42` and `=IF(TRUE,B1,42)` gives `#REF!`.

`SUM` and `SUMIF` can add up amounts that cancel even if a subtotal is too large. `=SUM(1e308,1e308,1,-1e308,-1e308)` gives `1`. With the same numbers, `AVERAGE` gives `0.2` and `NPV` at a zero rate gives `1`. `=AVERAGE(1e308,1e308)` gives `1e308` even though the sum is too large to show.

Sheets also keeps what the correction rounds away. In `=SUM(1e308,1e308,1e16,1,-1e16,-1e308,-1e308)`, the correction itself would lose the `1` when adding it to `1e16`. That `1` is what remains after the larger amounts cancel.

Text comparisons ignore case, including in `SUMIF` and `COUNTIF`. With `5 µg` (micro sign) in A1 and `5 μg` (Greek mu) in A2, `=A1=A2` gives `TRUE` and `=COUNTIF(A1:A2,A1)` gives `2`. Each cell keeps its original spelling.

`SUMIF` and `COUNTIF` take a criterion of up to 255 characters. It is either a value (`5`, `"done"`, `TRUE`) or text that starts with `=`, `<>`, `<`, `>`, `<=` or `>=` (`">10"`, `"<>done"`). `*` matches any characters, `?` matches one, and `~*` and `~?` match the characters themselves. Text that reads as a number matches that number and the cells with the same text: with the text `00712` in A2 and A4, `=COUNTIF(A2:A9,A2)` gives `2`. `""` matches empty cells and `"<>"` matches the rest. `=SUMIF(A2:A9,"Tea*",B2:B9)` adds the B values on rows whose A starts with Tea.

`=PMT(rate, payments, loan)` gives the payment each period, below zero because it is money out; a fourth argument is what is left at the end, and `1` as a fifth means payments at the start of each period. For an interest-only loan, `=PMT(5%,12,1000,-1000)` gives `-50` each period. `=NPV(rate, B2:B6)` counts its first payment one period from now, so add what is paid today outside it: `=NPV(8%,B3:B7)+B2`. `=IRR(B2:B7)` needs at least one payment out and one in. Its search starts from its second argument, the guess (10% when left out). Where more than one rate fits, another guess can give another of them, and not always the nearest. If it finds none, it shows `#NUM!`. `NPV` and `IRR` read a range row by row and leave out text and empty cells.

After one period at 10%, a loan of 100 has grown to 110. Leaving the full 110 outstanding makes the payment exactly zero, so `=IF(PMT(10%,1,100,-110),"Charge","Skip")` gives `Skip`. The same holds for a balance with cents. At 9%, 53 grows to 57.77, so `=PMT(9%,1,53,-57.77)` gives `0`.

`PMT` compares the balances at the same precision as `=`. Both `=PMT(8%,2,100,-116.64)` and `=PMT(-1%,1,12,-11.88)` give `0`. Leaving one cent less outstanding makes the payment nonzero.

`NPV` can keep a small payment when larger ones cancel after discounting. `=NPV(100%,-1e17,4,4e17)` gives `1`, the value of the second payment today.

One calculation does at most 2,000,000 steps: one for each cell a function reads in a range, one for each formula found in a range, and one for each 32 characters of the texts formulas take and criteria go through. After that, the formulas not yet calculated show `#CALC!`. A function over the same range, such as `=SUM(A:F)` in many cells, is calculated once and costs its range only once.

The footer and `read` explain formula errors.

| Error | When |
|---|---|
| `#REF!` | A reference outside the sheet or a circular reference |
| `#DIV/0!` | Division by zero or an average with no numbers |
| `#NAME?` | An unknown function or name |
| `#VALUE!` | Text where a number goes, also empty text (`=""`, or only spaces), which `SUM` and the like leave out of a range; or a text result over 5000 characters |
| `#NUM!` | A calculation outside the finite numeric range |
| `#N/A` | The wrong number of arguments |
| `#ERROR!` | Invalid syntax or a formula nested more than 256 levels deep; also a fault in Sheets itself, which stays in that cell |
| `#CALC!` | The sheet's formulas read more than 2,000,000 cells, or too much long text, in one calculation; read smaller ranges or shorter texts |

## File format and limits

The LiveWorker keeps four tables in SQLite.

```sql
CREATE TABLE cells (cell TEXT PRIMARY KEY, input TEXT NOT NULL, bold INTEGER NOT NULL DEFAULT 0, format TEXT);
CREATE TABLE columns (col TEXT PRIMARY KEY, width INTEGER NOT NULL);
CREATE TABLE moves (id INTEGER PRIMARY KEY CHECK (id = 1), n INTEGER NOT NULL);
CREATE TABLE row_moves (n INTEGER PRIMARY KEY, move TEXT NOT NULL);
```

- `cell` is an address such as `B3`. A cell with no input or formatting has no row. Formulas recalculate from their inputs.
- `input` preserves what was typed. A leading `=` followed by an expression marks a formula. Other inputs are numbers (`12`, `-1.5`, `1,234.5`, `1e3`, `12%`, `$5`), booleans or text. A leading apostrophe keeps `'007` as the text `007`.
- `bold` is 1 or 0. `format` is `number`, `percent`, `currency` or NULL. Two-decimal formats round ties away from zero, like `ROUND`. Currency displays `2.675` as `$2.68` and formulas still use `2.675`.
- `columns` holds widths in pixels from 32 to 800. A column starts at 100.
- `moves` holds the count of row moves. `row_moves` holds the last 256 of them by their number, each as JSON: `{"at":4,"count":2,"grow":3}` for two rows inserted before row 5 with three rows of totals below them (`grow` counts at least one row for edits still on their way, and is absent when Undo puts rows back), a negative `count` for rows deleted, `{"at":1,"to":8}` for rows 2 to 9 sorted, and `back` with the number of the move it undoes. Rows are counted from 0 here.
- A cell input holds up to 5000 characters and a sheet up to 1,000,000 input characters. A write with an invalid address or an input over either limit is refused in full.
- Sheets counts Unicode code points for these limits, for text joined by `&`, `CONCAT` or `CONCATENATE`, and for `COUNTIF` and `SUMIF` criteria. The grinning face (`U+1F600`) counts as one character. An emoji made of two code points counts as two.
- CSV imports accept files up to 5 MB.

Sheets has no charts, pivots, additional tabs, scripts or comments.
