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

Import takes a snapshot. Paste or import again when the source changes. Switching between **Actions**
and **Result** preserves the review. Running again resets the checkboxes. Switching shortcuts or
reloading clears the review.

**Meeting tasks** keeps unchecked Markdown tasks such as `- [ ] Send notes`, skipping checked tasks
and fenced code. **Save links** finds HTTP(S) links, removes known tracking keys such as `utm_source`
and `fbclid`, and keeps other query parameters and fragments. Review links before sharing. They can
still contain private information.

## Make your own

Choose **New shortcut** beside the Shortcuts title, give it a name and search **Actions**. Select an
action to add it at the end, or use the plus between steps to insert one. Drag steps on desktop or
use a step's menu to move or remove it. On a phone, the left panel holds your shortcuts and the
right panel holds the actions and result.

| Group | Actions |
|---|---|
| Text & lists | **Split text**, **Clean up items** (drops bullets, numbers and checkboxes), **Remove duplicates**, **Count repeats** (`bread ×2`), **Sort items**, **Limit items** (first or last 1–1,000) |
| Filter & change | **Filter items** (keep or remove matches), **Replace text** (plain text, any case), **Format each item** (`Buy {item}`, with `{n}` for its number and `{date}` for the day) |
| Extract | **Get unchecked tasks**, **Clean links**, **Extract details** (email addresses, `#tags`, `@mentions`, or numbers and prices) |
| AI | **Ask AI** (an instruction such as “Group by supermarket aisle”) |

Under **Output**, choose a checklist, bullets, a numbered list or plain text. **First action** puts
either **Copy** or **Download** first. Plain text downloads as a `.txt` file. Type `{date}` in the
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
cost, up to the daily limit you gave Shortcuts there. That includes items derived from a note you
supplied for that run. The examples use no AI.

- Shortcuts uses `alto.LanguageModel` with a JSON response schema and no tools. An invalid answer
  stops the run. Review the result before sharing it.
- **Stop** cancels a request. Switching shortcuts also stops it.
- Alto controls access and spending. If AI isn't set up, is denied or is over its limit, choose
  **Open Settings** from the error message.

## Sharing and limits

Each person has one Shortcuts library in Home. Owners and editors can change shortcuts. Viewers can
run and export them. Statewire shows changes across tabs, and edits to different fields combine.

The note saves when you pause typing or leave the field. **Run** and **Export shortcut** use the words
in the editor immediately. If someone else saved a different note while you were typing, your draft
stays in the tab. Run or export it before choosing **Use saved note** to discard it and see their edit.
For conflicts in other fields, **Export my copy** keeps the unsaved edit.

Agents can call the file's MCP tools. `list` returns saved shortcuts and the current `rev`. Send
that revision with a complete shortcut to `save` or with an ID to `remove`. A stale revision requires
another `list`. With `ask: true`, send an empty `input`. The `changed` event carries the new revision
for `wait_for_events`. Agents cannot run a shortcut or see a run's results.

Signed-out files use temporary device storage shared by tabs. Export a copy to keep it. When a file
moves to a host, the owner's device copy can initialize an untouched file. It never replaces edits
on the host.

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
Shortcuts is intended for Explore. The maintainers handle the key and first release. See the
[file handoff decision](ADR-file-handoff.md).
