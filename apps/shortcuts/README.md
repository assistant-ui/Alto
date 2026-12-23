# Shortcuts

**Save the steps you repeat on a note, then run them again with new text.** Each action gets the
previous result. Runs stay on the page unless you add **Ask AI**, which sends the items at its step to
Alto's AI model. No shortcut needs a connection, a script or access to other files.

## Try it

Shortcuts isn't in the App Store yet, so Home doesn't list it. Open it with `pnpm app:stub shortcuts`
(see [Local preview](#local-preview)). Pick **Shopping list** and press **Run** or **⌘ / Ctrl + Enter**. The example starts with `Coffee, bread, milk, bread, apples`.
Splitting makes five items. Removing the second “bread” leaves four.

1. Open **Run details** to see how many items each step produced. Tick any groceries you already have.
   The **Markdown** view shows the exact text you can copy or download, including checked items.
2. Replace the note with `Tea, rice, milk, tea` or import a UTF-8 `.txt`, `.md` or `.markdown` file.
   **Previous run** keeps the original list, title and destination available for comparison. Press
   **Run** again. **Groceries** now has three items.
3. Choose **Copy for Docs**. In an editable [Docs](../docs/README.md) file, paste into an empty
   paragraph. The heading and checkboxes become ordinary Docs blocks. You can also **Download .md**
   and import it into Markdown. If the browser blocks copying, select the result text manually.

The note is a saved snapshot. Paste or import it again when the original changes. A run never edits the
source or sends the result to another app. Checks in the review are included in copies and downloads,
and reset on the next run. Switching between **Actions** and **Result** preserves the review.
Changing shortcuts or reloading clears the review and leaves the saved shortcut intact.

**Meeting tasks** keeps unchecked Markdown tasks such as `- [ ] Send notes`, skipping checked tasks
and fenced code. **Save links** finds HTTP(S) links, removes known tracking keys such as `utm_source`
and `fbclid`, and keeps other query parameters and fragments. Review links before sharing. They can
still contain private information.

## Make your own

Choose **New shortcut** (the plus beside the Shortcuts title), give it a name and search **Actions**.
Select an action to add it at the end, or use the plus between steps to insert one. With a mouse, the
plus shows as you point between steps. Drag actions into position on desktop. The menu on each
row also moves or removes that step.

| Group | Actions |
|---|---|
| Text & lists | **Split text**, **Clean up items** (drops bullets, numbers and checkboxes), **Remove duplicates**, **Count repeats** (`bread ×2`), **Sort items**, **Limit items** (first or last 1–1,000) |
| Filter & change | **Filter items** (keep or remove items containing some text, any case), **Replace text** (plain text, any case), **Format each item** (`Buy {item}`, with `{n}` for its number and `{date}` for the day) |
| Extract | **Get unchecked tasks**, **Clean links**, **Extract details** (email addresses, `#tags`, `@mentions`, or numbers and prices) |
| AI | **Ask AI** (an instruction such as “Group by supermarket aisle”) |

Choose a checklist, bullets, a numbered list or plain text, the destination and a title. Type `{date}` in
the title to add the day of the run, such as `Groceries {date}` → `Groceries 2026-12-20`. Plain text has
no Markdown marks: copy it into a message or download a `.txt`.

Turn on **Ask each run** under the note when the text changes every time. Shortcuts then asks for the
note when you press **Run** and keeps it only in memory, for the next run in the same session. It isn't
saved, so it isn't in exports either. Turning it on removes a saved note after you confirm.

## Ask AI

**Ask AI** sends the items at its step and your instruction to Alto's AI model, through
`alto.LanguageModel`, and continues with the list it answers. Nothing is sent until a shortcut with
that step runs. The other actions never leave the page. The model is the one set up in Alto Settings.
Alto asks once whether Shortcuts may use it, and the app's AI spend limit applies.

- The answer must be a JSON list of text items. Anything else stops the run with a message, and the
  items are shown as text, never as HTML. Review the list before you copy it, as with any run.
- **Stop** ends a run while the model answers. Running another shortcut stops it too.
- When AI isn't set up, isn't allowed or is over its limit, the message offers **Open Settings**.
- The example shortcuts don't use AI. Up to 1,000 items go to one step. The instruction holds 500
  characters.

## Phones and narrow windows

On a phone, tap the name at the top to switch shortcuts. Use **Workflow**, **Actions** and **Result**
under it to move between the editor, the action library and the last run. The same three tabs show on
any window narrower than 1,024 pixels.

Shortcuts draws with Alto's own components and tokens (`alto-ui`), as Mail, Markdown and Files do, so
it follows the light and dark themes and the touch sizes of every other app.

The shortcut menu can rename, duplicate, export or delete a shortcut. **Import shortcut** adds a copy
from an exported `.shortcut.json`. These files include the input. Share them only with people who
should see the note. Deleting all shortcuts leaves the library empty until you create or restore one.

## Files and installation

- A hosted Shortcuts file keeps the library in its LiveWorker. Everyone on that file can see its
  inputs and run the shortcuts. Owners and editors can save. Concurrent edits reject a stale save.
  Export your edits before reloading the newer library.
- Signed-out files use temporary, per-file device storage. It can be cleared on quit. Export a copy
  to keep it. When Alto moves the file to a host, the owner’s cached copy only initializes an empty
  revision. The app never replaces an edited hosted library with a device cache.
- A file holds up to 50 shortcuts and 100 KiB of JSON. Each accepts 20,000 characters and up to 16
  processing steps, producing at most 1,000 list items. A step's text field holds 200 characters.
  Imports accept only the built-in action schema. Libraries saved before these actions still open.
- Shortcuts has no DID, publisher key or update feed yet, so `pnpm app publish --changed` leaves it
  out and Home doesn't offer it. Its first release (a DID in `alto.did`, Mint's key in its DID document,
  then `pnpm app publish shortcuts --first`) is a person's call. See the
  [file handoff decision](ADR-file-handoff.md).

## Local preview

Run `pnpm app:stub shortcuts` and `pnpm app:stub docs` in separate terminals. Open the printed URLs.
The stubs run the actual app backends against in-memory SQLite. Reload keeps edits, stopping a stub
discards them. Append `?role=viewer` to check read-only access. Stop each server with Ctrl+C. The stub
has no Alto shell, so **Ask AI** stops with “Ask AI runs inside Alto”.

Build the app alone with `pnpm exec vite build -c apps/shortcuts/vite.config.ts`.
