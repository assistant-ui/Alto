# Split costs in Sheets

Sheets keeps **one spreadsheet per file**, live for everyone on it and for their agents. Use it to add up what Saturday’s walk costs. A sheet has columns A to Z and rows 1 to 1000.

## Add up the costs

1. [Sign in](../01-start-here/02-sign-in.md) and open [Explore](https://alto-os.com/explore). Under **Studio**, choose **+** beside **Sheets**. Alto puts it on Home. Then open **Home** from the sidebar. If Sheets is on Home already, skip this step.
2. On Home, open the menu for **Sheets** with a right-click or a long press and choose **New file**. [Save it](../02-apps-and-files/02-files-and-drafts.md#create-and-name-a-file) as *Saturday walk*.
3. Type *Item* in A1 and *Cost* in B1. Enter moves down and Tab moves right. Below them, add *Train tickets* and `24`, *Picnic* and `18`, and *Coffee* and `7.50`.
4. Type *Total* in A5. In B5, type `=SUM(`, click B2, type `:`, click B4, then type `)` and press Enter. The click puts the cell’s address into the formula. B5 shows `49.5`.
5. Select B2 to B5 by dragging or with Shift and the arrow keys. Choose **Number format → Currency**. The costs show as `$24.00` and the total as `$49.50`.

![A sheet with three costs and a total row. The total in B5 is $49.50, and the formula bar shows =SUM(B2:B4).](../screens/sheets.png)

- **`#NAME?` in the cell?** Text inside a formula needs quotes: `="Total: "&B5`.
- **Something else in red?** Select the cell. The bar at the bottom says what’s wrong.

## Sort and add a row

Select any cost and open **Sort**. The menu names what moves, such as *A2:B4, by column B; the total in row 5 stays*. Whole rows move, so each cost stays beside its item, and a total row at the end stays where it is.

To add an item, select a cell in row 3 and choose **Rows → Insert a row above**. A range takes in a row inserted inside it, so the total’s `=SUM(B2:B4)` becomes `=SUM(B2:B5)` and moves to B6. Deleting a row shrinks the range again. ⌘Z or Ctrl+Z undoes either.

## Try other numbers

What if the picnic costs more? Select its cost and choose **Try numbers** (the sliders at the top). Drag the slider: the total goes along, with the change beside it. Only you see this. **Keep** writes the number into the sheet, and one Undo takes it back. **Back** leaves the sheet as it was.

## Share the sheet

[Invite the others](../02-apps-and-files/03-sharing.md) as editors so they can add their costs. Everyone sees each change as it’s made. Two people changing different cells both keep their changes. Viewers can read the sheet and export it, but can’t change it.

To ask an assistant about the costs, [connect it to the file](../03-ai-and-agents/06-connect-an-agent.md). It can read each cell’s input and value, write cells, clear a range, and insert or delete rows. It has the same access you do.

## Take it elsewhere

Open the file’s menu from its name at the top left and choose **Export CSV**. The file has the values as the sheet shows them. Text that starts like a formula, such as `=` or `-`, gets a `'` in front so Excel or Google Sheets keeps it as text. **Import CSV** in the same menu reads a file into the sheet from the selected cell.
