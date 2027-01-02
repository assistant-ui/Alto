# Shortcuts

**Save the steps you repeat on a note and run them again with new text.** Each action works on
the previous result. A run never edits another file, reads live files or runs on a schedule.

## Try it

Open the [local preview](#local-preview), choose **Shopping list** and press **Run** or
**⌘ / Ctrl + Enter**. Splitting `Coffee, bread, milk, bread, apples` gives five items. Removing the
second “bread” leaves four.

1. Open **Run details** to see the item count after each step. Tick any groceries you already have.
   **Markdown** shows the exact text you can copy or download, including checked items.
2. Replace the note with `Tea, rice, milk, tea` or import a UTF-8 `.txt`, `.md` or `.markdown` file.
   **Previous run** keeps the original list available for comparison. Press **Run** again.
   **Groceries** now has three items.
3. Choose **Copy** to paste the result elsewhere, or **Download .md** to keep a file. If the
   browser blocks copying, select the text in the preview and copy it manually.

Import takes a snapshot, and Undo brings the old note back. Paste or import again when the source
changes. Switching between **Actions** and **Result** preserves the review. If a run fails, **Previous run** keeps the last successful list
and its checkmarks. The next successful run resets the checkboxes. Switching shortcuts or reloading
clears the review.

**Meeting tasks** keeps unchecked Markdown tasks such as `- [ ] Send notes` and nested ones like `1. - [ ] Book trip`.
Both a quoted list (`> - [ ] Book room`) and a quote inside a list (`- > - [ ] Book room`) give `Book room`.
**Get unchecked tasks** keeps dates ending in a dot when they include a year or the day is above 12.
It removes a bullet (`-`, `*` or `+`) between the date and the checkbox. Both `24. 12. [ ] Gifts`
and `24. 12. - [ ] Gifts` become `24. 12. Gifts`. It treats `1. 2. [ ] Pay` and `1. 2. - [ ] Pay`
as nested lists and returns `Pay`.
It accepts tabs and Unicode spaces, including nonbreaking spaces, after bullets and numbers.
Like **Split text**, it treats Unicode line and paragraph separators as line breaks. It skips checked tasks
and fenced code, including examples inside list items and quotes. A fence indented four or more
columns past the text around the block stays inside it; where the opening fence is that deep itself,
count from the opening fence. Only ASCII spaces and tabs may follow a closing fence on the same line.

**Save links** keeps punctuation in paths such as `https://a.test/p—q`. It finds HTTP(S) links
separated by just a comma, semicolon, bullet (`•`, `‣`, `◦`, `▪` or `●`), middle dot (`·`),
em dash (`—`), en dash (`–`) or ellipsis (`…`).
**Clean links** recognizes bullets and middle dots in both text and emoji form.
It splits `https://a.test/▪️https://b.test/` into two links and keeps `https://a.test/p▪️q` intact.
A doubled dash or ellipsis (`——`, `––` or `……`) also separates links.
For example, `https://a.test/?utm_source=foo&#top,HTTPS://b.test/` gives `https://a.test/#top` and
`HTTPS://b.test/`. It removes known tracking keys such as `utm_source` and `fbclid` and keeps other
query parameters and fragments. A link ends at either mark in a non-ASCII bracket pair such as
`（）`, `「」`, `『』`, `【】`, `《》`, `〈〉`, `［］`, `〔〕`, `〖〗`, `｛｝` or `＜＞`.
Both `https://a.test/［官网］` and `https://a.test/《书》` give `https://a.test/`.
Balanced `()`, `[]` and `{}` stay in the link, as in `https://[::1]/a(b)`.
**Clean links** keeps a comma- or semicolon-separated list of URLs together in a Markdown destination.
Both `[Open](https://reader.test/?urls=https://a.test/,https://b.test/)` and
`[g]: https://reader.test/?urls=https://a.test/,https://b.test/` give one link.
Inside angle brackets, the URL ends at `>` even if a closing bracket has no match.
`<https://a.test/a)b>`, `[Guide](<https://a.test/a)b>)` and `[g]: <https://a.test/a)b>`
all give `https://a.test/a)b`.
**Clean links** undoes Markdown escapes in the text and destination of inline and reference links.
For example, `[Guide](https://a.test/a\(v2\))`
gives `https://a.test/a(v2)`, and `[g]: https://a.test/a\_b` gives `https://a.test/a_b`.
It drops sentence punctuation after a URL in a longer label. For example,
`[see https://a.test/foo, more](https://b.test/bar.)` gives `https://a.test/foo` and `https://b.test/bar.`.
When a URL is the whole link text, even in bold, italics or code, **Clean links** compares it
with its destination after removing trackers.
For example, `[**https://a.test/Warner_Bros.**](https://a.test/Warner_Bros.)`
gives `https://a.test/Warner_Bros.` twice. **Save links** keeps one copy.
If the destination matches only without the final punctuation, **Clean links** drops it.
If it points elsewhere, the whole URL keeps its punctuation.
For `[https://a.test/go!][1]`, the definition `[1]: https://a.test/go` gives `https://a.test/go`
twice. In the short forms `[https://a.test/go!][]` and `[https://a.test/go!]`, the text is the name
of the definition. Only a title in quotes or parentheses can follow the address in a definition. It can
run over lines, but not over a blank one. So `[1]: nice site` is a note, and a later `[1]:` with an address
counts. Reference names follow Markdown’s case folding. `Straße` matches `STRASSE`, and `ς` matches `σ`.
In both the link and its definition, a line break in the name counts as a space.
A name can’t span a blank line.
The first matching definition wins. Without a definition, **Clean links** reads the URL as plain text.
In `[https://a.test/a\_b](https://a.test/a_b)`, both links give the same address.
**Clean links** reads character references once in Markdown link text and destinations before removing
tracking keys. For example, `[https://a.test/?utm_source=m&amp;b=2](https://a.test/?utm_source=m&amp;b=2)`
gives `https://a.test/?b=2` twice. **Save links** removes the duplicate.
In plain text, `&amp;` stays as written and a backslash ends the link.
A link ends at non-ASCII terminal punctuation, including the Arabic comma (`،`), semicolon (`؛`) and
question mark (`؟`), the Urdu full stop (`۔`) and the Hindi danda (`।`).
Curly single quotes can enclose a link or a whole sentence. `见‘https://a.test/O’Reilly’中文`,
`‘https://a.test/O’Reilly，值得一读’` and `‘https://a.test/O’Reilly is worth reading’` all give
`https://a.test/O’Reilly`. In a quoted path, `’` before Chinese, Japanese or Korean text ends the link.
Use a space before English prose so `’now` won't read as part of the path.
A zero-width space, word joiner or bidirectional control ends a link. Zero-width joiners and
non-joiners stay in the link, as do percent escapes such as `%E2%80%8E`.
Review links before sharing. They can still contain private information.

## Make your own

Choose **New shortcut** beside the Shortcuts title, give it a name and search **Actions**. Select an
action to add it at the end, or use the plus between steps to insert one. Drag steps on desktop or
use a step's menu to move or remove it. On a phone, the left panel holds your shortcuts and the
right panel holds the actions and result.

| Group | Actions |
|---|---|
| Text & lists | **Split text** (“、”, “，” and “،” count as commas, “；” and “؛” as semicolons; “1,5 l” and “1,200” stay whole; where numbers have both “,” and “，” between them, “，” separates them; in a list of numbers, put a space after each comma), **Clean up items** (drops bullets, a list’s numbers and checkboxes, but keeps dates such as “3. Oktober”, “3. OCT”, “29. 12. 2026” and “2026. 12. 29. meeting”), **Remove duplicates**, **Count repeats** (`bread ×2`), **Sort items**, **Limit items** (first or last 1–1,000) |
| Filter & change | **Filter items** (keep or remove matches), **Replace text** (plain text, any case), **Format each item** (`Buy {item}`, with `{n}` for its number and `{date}` for the day) |
| Extract | **Get unchecked tasks**, **Clean links**, **Extract details** (email addresses, `#tags`, `@mentions`, or numbers and prices) |
| AI | **Ask AI** (an instruction such as “Group by supermarket aisle”) |

**Clean up items** turns `▪️ ☑️ Milk` into `Milk`. A `▪️` inside the text stays as written.
It removes leading quote marks one at a time (`>> 5` becomes `> 5`) and stops at a numeric comparison
like `>5`, `> 5 kg`, `> -5 °C`, `>= - 5 °C` or `> − 5 °C`, treating a spaced bullet after `>`
as a list marker (`> - 5 eggs` becomes `5 eggs`).
Other comparisons that stay intact include `>= 5`, `> .75`, `> €5`, `> ½ cup`, `>= ½` and `> US$5`.
Even a single task like `1. - [ ] Bread` or `1. [x] Bread` becomes `Bread`.
Both `> - [ ] Book room` and `- > - [ ] Book room` become `Book room`.
A `>` after the checkbox stays, so `- [ ] > 5 kg` becomes `> 5 kg`.
It cleans each line, so it can also come before **Split text**.
Like **Meeting tasks**, it accepts a single tab or Unicode space in place of the space in `[ ]`.
It skips empty bullets (`-`, `*`, `+` or `–`) and checkboxes without a label, such as `- [ ]` and `[x]`.
A number on its own, like `2.`, stays in the list.
As in **Get unchecked tasks**, a list number has one to nine digits before `.` or `)`.
`1234567890) Book` stays intact, as do consecutive lines like `1234567890. Invoice` and `1234567891. Invoice`.
It keeps `24. 12. Gifts` and `24. 12. - [ ] Gifts` intact. In a numbered list, `1. 5. 12. 2026: dentist`
becomes `5. 12. 2026: dentist`, and `2. 3. Oktober` becomes `3. Oktober`.

**Remove duplicates** and **Count repeats** treat `é` and `e` followed by a combining acute accent
as the same letter, even after **Replace text** or **Format each item**. Both keep the first spelling
they receive. **Count repeats** ignores case. In **Remove duplicates**, choose **Match case** to keep
`É` and `é` separate.

When ignoring case, **Filter items**, **Remove duplicates** and **Count repeats** match the micro
sign (`µ`) and Greek mu (`μ`) just as **Replace text** does. For example, `5 µg` followed by `5 μg`
gives `5 µg ×2` in **Count repeats**.

In **Extract details**, **Email addresses** keeps addresses such as `नमस्ते@उदाहरण.भारत` and
`person@example.xn--p1ai` whole. It skips the whole address if the part before `@` starts or ends
with a dot or contains `..`. The same applies if a combining mark starts the address or follows
punctuation. Hyphens can appear inside a domain label, as in `lee@daily-report.com`, but a hyphen
at either end of a label rules out the whole address, as in `ann@good.co-.com` or `ann@good.co.-bad.com`.
It skips addresses with two or more dots between domain labels, as in `ann@good.co..bad.com`.
It leaves out a sentence’s final period, ellipsis or trailing dashes. For example, `ann@example.org-`,
`ann@example.org- note`, `ann@example.org-- note` and `(ann@example.org-)` all give `ann@example.org`,
even after **Split text** by lines.
It skips addresses with a second `@` or unsupported endings such as `person@example.com7`
or `person@example.xn--`.

Japanese and Chinese put no space before an address, and Korean writes its particle right after one. An address
in ASCII letters is read out of such text: `メールはtaro@example.comまで` gives `taro@example.com`, and
`메일은 kim@example.com으로` gives `kim@example.com`. Where those letters can be part of the address, as in
`홍길동2@example.com` or `kim영희a@example.com`, it stays whole.

**#Tags** and **@Mentions** keep names with combining marks intact, including `#हिन्दी`,
`@মিতা` and `@ana@भारत.भारत`. **@Mentions** keeps hyphens inside a host label and leaves out
trailing dashes, so `@ana@my-home.org-` gives `@ana@my-home.org`. Each label must start and end
with a letter or number. **@Mentions** skips `@ana@good.co.-bad.com` and `@ana@good.co-.com` entirely.

**Numbers & prices** keeps signs in `+3.50`, `−10%`, `+€5` and `$+80`. In `2+3`, it returns `2` and `3`.
It reads numbers next to Japanese, Chinese and Korean letters, as in `合計1200円`, but not ones joined to letters of
other scripts, such as `iPhone15`. A `−` or `+` after such a letter is kept (`前年比−10%`), except
after a number with its unit: `100円−30円` gives `100` and `30`, and `3月売上−10%` gives `3` and `−10%`. What follows both
numbers is their unit, whatever it is (`1200株−300株`, `50㎡−30㎡`), but not a slash or an “and” between values (`10℃/−3℃/5℃` and `5と−3と2` keep the minus); with `100円−30`, `units` in `src/extract.ts` lists the common ones. A hyphen isn't: in `コロナ-19`
it joins the two.
It keeps fractions (`1/2`, `1⁄2`, `⅝`) and mixed numbers (`4⅜`, `1 1/2`, `-4 3⁄4`) as written.
A comma between two of them separates the items even without a space. For example, `1/2,3/4` gives
`1/2` and `3/4`, and `1 1/2,2 1/2` gives `1 1/2` and `2 1/2`.
The same goes for two numbers with decimal points. `1.25,2.50 €` gives `1.25` and `2.50 €`,
while `1.234,56 €` and `$1,234.56` each stay whole.
It keeps ranges such as `.5–.75`, `1 1/2–2 1/2` and `2e-6–3e-4` as one item each.
If every item is a range, commas usually separate them even without spaces. For example,
`1 200–1 500,1½–2,2e-6–3e-4` gives `1 200–1 500`, `1½–2` and `2e-6–3e-4`.
If the next range starts with a mixed number like `1 1/2`, put a space after the comma, as in
`10–20, 1 1/2–2`. Without that space, `10–20,1 1/2–2` gives `10–20,1` and `1/2–2`.
In `10–20,5`, `1,5–2,5` and `1,200–1,500`, the commas stay with the numbers.
Ranges like `10%–20%` and `1‰–2‰` also stay whole. A space in `10% 20%` separates two items.
After an en dash, the second number can have its own sign, as in `-10–-5` and `−10–+5`.
If the first number is negative, as in `−10–+5` or `€−10–+5`, the `+` stays with the range
even when more digits follow. For example, `−10–+5 2026-12-30` gives `−10–+5` and `2026-12-30`.
An international phone number keeps its `+` after an en dash. `Room 12–+49 30 1234567` gives
`12` and `+49 30 1234567`. A price range such as `-1 200–+1 000 000 €` stays whole.
A full date after a space stays separate from a signed number, range or phone number.
For example, `5–+10 2026-12-30` gives `5–+10` and `2026-12-30`, and `030 123 4567 2026-12-29`
gives `030 123 4567` and `2026-12-29`.
A short date with slashes does too: `(555) 123-4567 12/29/26` gives `(555) 123-4567` and `12/29/26`.
A date that starts with its year ends a phone number only if the year is from 1900 to 2099 and the month
and day are possible ones, so `+49 151 2345-67-89` stays whole.
After a space, only proper fractions with no leading zeros and a denominator of 2, 3, 4, 5, 6, 8 or 16
join the preceding number. For example, `365 24/7` gives `365` and `24/7`.
It keeps numbers such as `2.5e-8` and `6.022e23` in scientific notation.
In `030 123 4567,1e5,2e3`, it returns `030 123 4567`, `1e5` and `2e3`.
A decimal comma in `1,5e3` stays in the number.
Dates stay whole with ordinary (`2026-12-29`), typographic (`2026‐12‐29`) or nonbreaking (`2026‑12‑29`) hyphens.
A comma before or after a date (`2026-12-29`, `12/30/2026` or `29.12.2026`) separates items,
even without a space. Short dates with slashes work in either order. Both `12/29/26,12/30/26`
and `29/12/26,30/12/26` give two dates.
A comma also separates items before a time or after a time range.
For example, `9:00-10:00,11:00-12:00` gives two ranges.
After hours and minutes, a currency symbol or grouping can mark a new amount, as in `9:30,1 200 €`.
The comma in `9:30,555-123-4567`, `9:30,1-555-123-4567` or `9:30,1e5` separates the time from
the phone number or the number in scientific notation.
Local phone numbers stay whole with or without a space after the comma.
For example, `9:30,0151 23456789` gives `9:30` and `0151 23456789`.
Digits alone stay with the time, so `2026-12-29,9:30,5` gives `2026-12-29` and `9:30,5`.
Map scales such as `1:50,000` and `1:10,000,000` and lap times such as `1:23,45` stay whole.
After hours and minutes or a map scale, a comma can separate a decimal, a fraction or a mixed number with a one-digit
whole part. For example, `9:30,12.50` gives `9:30` and `12.50`, and `1:12,500,1 1/2` gives `1:12,500` and `1 1/2`.
In `1:12,500,0.5` and `1:12,500,1/2`, the second comma ends the scale. Put a space after the comma if the next item
starts with a group of three digits. Shortcuts reads `1:12,500.25` as `1:12` and `500.25`, and `1:12,500,000.50` as
`1:12` and `500,000.50`.
A price after a comma stays separate from a scale such as `1:5,000`, `1:63,360`, `1:250,000` or `1:2,500,000`.
For example, `1:250,000,1 200 €` gives `1:250,000` and `1 200 €`, and `1:10,000,000,5 €` gives
`1:10,000,000` and `5 €`. Shortcuts reads `1:12,500,5 €` as a time (`1:12`) and a price (`500,5 €`).
After seconds, the comma stays with the fraction in `23:59:07,500` unless a date or time follows.
In `2026-12 200 €`, it returns `2026-12` and `200 €`.
A leading currency symbol or a three-digit group that starts with `0` keeps the range whole,
as in `€2000-10 500`, `2000-12 000 €` and `2000-12 050 €`.
The same hyphens stay in exponents (`2.5e‑8`, `2e‐6–3e‐4`), time zone offsets (`‑05:00`), prices (`‐5 €`, `5,‑ €`)
and phone numbers (`+44 20 7946‐0958`).
It keeps a timestamp such as `2026‑12‑20T14:35:20Z`
or `2026-12-20T14:35:20.123+05:30` as one item, exactly as written. A currency symbol before
or after the amount keeps groups of three digits together, as in `€1 234,56` or `1 234,56 €`.
A price keeps its currency symbol (`€`, `$`, `£`, `₹`) and leaves out currency codes such as `EUR` and `USD`.
Thin spaces stay as written, including next to the currency symbol, as in `€ 1 234,56` or `2 500 €`.
In `€1 234,56,2 500 €`, `€1 234,56,500 €` and `€1234,56,2 500 €`, only the second comma separates the two prices.
Commas before the decimal point stay with the price. `$1,234,567.89,500 €` gives `$1,234,567.89` and `500 €`.
The same goes for prices grouped with dots or apostrophes and for price ranges: `€1.234,56,2.000 €`
gives `€1.234,56` and `2.000 €`, and `€10–12,50,300 €` gives `€10–12,50` and `300 €`.
In `800‐1 500 €` and `1 200‑1 500 €`, both amounts and the currency symbol form one item.
In `99–1 200 €` and `€1000–1 200`, the `1` has fewer digits than the first price, so `1 200` stays together.
Only digits before the decimal point or comma count, so `99,50–1 200 €` and `€99.50–1 200` also stay whole.
In `€5–10 200`, the `200` stays separate.
Prices ending in a fraction, such as `€1 200⅜` and `1 200⅜ €`, also stay whole.
It keeps `+1 234 567,50` whole when thin, nonbreaking or narrow nonbreaking spaces separate groups of three.
At the end of a sentence, `+1.234.567,89.` gives `+1.234.567,89`.
With an ordinary space and no currency symbol, `1 200` gives two items.

Phone numbers keep ordinary, nonbreaking and narrow nonbreaking spaces as written.
They stay whole after a name or currency symbol. `Anna,030 123 4567` gives `030 123 4567`, and
`5 €,555-123-4567,42` gives `5 €`, `555-123-4567` and `42`.
A leading `1-` stays with the phone number. `1-555-123-4567,12,50 €` gives `1-555-123-4567` and `12,50 €`.
In `555-123-4567 1/2`, it returns `555-123-4567` and `1/2`.
Even without spaces, `555-123-4567,555-987-1234,1e5,2e3` gives `555-123-4567`, `555-987-1234`, `1e5` and `2e3`.
In `+34 612 345 678,42`, the last group of three stays with the phone number and `42` is a
separate item. In `+45 12 34 56 78 12,50`, the phone number ends at `78` and the next item is
`12,50`. If the grouping is ambiguous, include the currency symbol, as in `12,50 €`.

Under **Output**, choose a checklist, bullets, a numbered list or plain text. The result has
**Copy** and **Download**. Plain text downloads as a `.txt` file. Type `{date}` in the
list title to include the day of the run.

The shortcut menu can rename, duplicate, export or delete a shortcut. **Import shortcut** adds a
copy from an exported `.shortcut.json`. Deleting every shortcut leaves the file empty until you
create one, import one or restore the examples.

## Which text is shared?

Anyone with access to the file can read saved notes. Exports include them too. Turn on **Ask each run**
to supply a note when you press **Run**. Confirming removes any saved note for everyone. The new note
stays in that tab, out of the file, agent tools and shortcut exports. You can still copy or download
the result.

**Ask AI** is optional. Before a run that uses AI, review the instructions and choose **Run with AI**.
Each AI step sends its current items and instruction to the AI model set up in Alto Settings, at your
cost, up to about the daily limit you gave Shortcuts there. That includes items derived from a note you
supplied for that run. The examples use no AI.

- Shortcuts uses `alto.LanguageModel` with a JSON response schema and no tools. An invalid answer
  stops the run. Review the result before sharing it.
- **Stop** cancels a request. Switching shortcuts also stops it.
- Alto controls access and spending. If AI isn't set up, is denied or is over its limit, choose
  **Open Settings** from the error message.

## Sharing and limits

Each person has one Shortcuts library in Home. Owners and editors can change shortcuts. Viewers can
run and export them. Statewire shows changes across tabs, and edits to different fields combine.
Shortcuts can save what you type in a step while someone else adds, moves, changes or removes other steps.
If another editor changes what's in a step's row, its open add menu, options menu or choice list
closes. Check the step and reopen the menu to continue.

The note, the title and the text in steps save when you pause typing or leave the field. **Run** and
**Export shortcut** use the words in the editor immediately. If you edit the second of two identical
steps while someone changes a third, your words still go into the second step. Your unsaved words
stay in the tab if the number of matching steps changes or someone else edits the same field.
The same applies when a move leaves it unclear which of several identical steps you edited.
Words in one of several identical steps can also stay in the tab when others change more than one other step.
If your edit would make a step identical to another one you saw when you started typing, the whole list
of steps must still match the original or already match your edit. Run or export unsaved changes before
choosing **Use saved version** to discard them and see the other edit.
For conflicts in other fields, **Export my copy** keeps the unsaved edit.

Agents can call the file's MCP tools. `list` returns saved shortcuts and the current `rev`. Send
that revision with a complete shortcut to `save` or with an ID to `remove`. A stale revision requires
another `list`. With `ask: true`, send an empty `input`. The `changed` event
(`wait_for_events`) says only that it changed: `list` has the new revision. Agents cannot run a shortcut or see a run's results.

Signed-out files use temporary device storage shared by tabs. Export a copy to keep it. When a file
moves to a host, the owner's device copy goes in by itself only while the file is untouched and nobody
else can open it. Otherwise the page asks first, and adds the shortcuts beside the file's own.

- A file holds 50 shortcuts and up to 100 KiB of JSON. Each shortcut holds up to 16 steps.
- A note can contain 20,000 characters. Longer pastes stay visible with a warning so you can shorten
  them. Step text fields hold 200 characters and AI instructions hold 500.
- Each step can produce up to 100,000 characters across all items. The final list and each AI step
  accept up to 1,000 items. Put **Limit items** before an expanding step to reduce its input.

## Local preview

Run `pnpm app:stub shortcuts` and open the printed URL. Open it in a second tab to check live edits
or append `?role=viewer` for read-only access. The stub uses the app backend with in-memory SQLite.
Reloading keeps edits until you stop the stub with Ctrl+C. The stub has no shell, so **Ask AI**
reports that it runs inside Alto.

Build with `pnpm exec vite build -c apps/shortcuts/vite.config.ts`. The app's Vite port is 10087.
People add it from Explore. A change on main is released by itself, or with `pnpm app publish shortcuts` (Mint signs it). See the
[file handoff decision](ADR-file-handoff.md).
