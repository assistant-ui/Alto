# Shortcuts and file access

## Problem

People repeat the same edits between notes and lists. A shortcut should repeat those edits on chosen text without
giving the app access to unrelated files or letting a saved action write into a document on its own.

## Decisions

- Run a bounded list of built-in text operations on the page. A person types, pastes or imports one text file.
  Review the result before copying or downloading it. No scripts, live file reads or background triggers.
- **Ask AI** sends the items at that step and the instruction to the shell's model through `alto.LanguageModel`.
  Alto controls the app's existing `ai` capability and spend limit. Give the model no tools and require a
  JSON response containing a list of text items.
- Bound the combined text after each step to 100,000 characters. Stop an expanding replacement or template
  while building it. Counting items alone leaves a single string free to grow at every step.
- Keep saved definitions and notes in the file's LiveWorker. As in Baseline, pages subscribe through Statewire
  and agents use the same validated edits through MCP. Owners and editors change the file. Other readers can
  inspect it. Reject conflicting edits and preserve changes to other fields. A device copy can initialize an
  untouched host once. Use one Home library per person, as Stickies does.
- Keep a note draft in the tab while someone types. Run and export use those words immediately. Save after
  a pause or on blur against the text the edit started from. On conflict keep the local words available
  until the person chooses to use the saved note.
- Agents can edit a definition but cannot run it. A run uses a snapshot. Show the instruction and ask before
  sending text to AI, even when another editor or an imported shortcut supplied the step. A note requested at
  run time stays in that tab, outside the library, agent tools and exports.
- Copy or download the result in a separate gesture. The destination app decides how to handle pasted text.
- People will add Shortcuts from Explore. The maintainers handle the signing key and first release.
  Leave the DID, publisher key and update feed out of this change.

## Alternatives

The picker opens only an app's own files. Files' index is private to Files and returns no contents. An embedded
file is read-only and discloses no data to its parent. Brain Dump and Markdown have MCP read tools and Docs
has edit, but custom connections, including Switchboard's, cannot reach Alto hosts. An agent session belongs
to its agent. None of these is a grant to Shortcuts.

A page embed could send a selection to an installed, identified recipient. Docs would need to expose a new
page to embedding apps and confirm a write inside that frame. An explicit paste into a document the person
opened works across installations and leaves that new public contract out of this change.

## Consequences

Import takes a snapshot. Import or paste again after changing the source. A run alone never writes to Docs.
Direct rereading or appending would need a separately approved, revocable file grant with explicit read or
append rights. This change uses the existing "ai" capability and adds no platform API, new permission,
published identity or release.

## Verification plan

Exercise all starters, every action, order and parameter changes, empty and malformed inputs, reruns and
deletion. Run Ask AI against a shell's answer, a stop and each refusal (not set up, denied, over limit, refused,
interrupted, malformed answer). Reload after edits. Try concurrent and denied changes from tabs and
agents, and check oversized notes and outputs. Check the production bundle, light and dark layouts, phone sizes,
keyboard use and clipboard refusal.
