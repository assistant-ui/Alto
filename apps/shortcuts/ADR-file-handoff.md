# Shortcuts and file access

## Problem

People repeat the same edits between notes and lists. A shortcut should repeat those edits on chosen text without
giving the app access to unrelated files or letting a saved action write into a document on its own.

## Decisions

- Run a bounded list of built-in text operations on the page. A person types, pastes or imports one text file.
  Show the result before it leaves the page. No scripts, background triggers or network actions.
- One action may leave the page: **Ask AI**, which a person adds to a shortcut themselves. When it runs it sends
  the items at its step and the person's instruction to the shell's model through `alto.LanguageModel` (the
  existing "ai" capability in the manifest, which Alto approves per app, under the app's spend limit). The
  answer must be a JSON list of text items and goes through the same review before it leaves the page. No tools
  are given to the model, so it can't read or change anything else.
- Save the definitions and their editable input together in the current Shortcuts file. Use the LiveWorker's
  storage and roles, with a revision to reject stale writes. As in Markdown, a device file has a temporary cache
  until it moves to a host. Let people take a shortcut with them as a file.
- Use Markdown as the handoff. Copy or download is a separate gesture. In Docs, pasting a headed list into an
  empty paragraph inserts native blocks through the normal editor command. Only the person chooses the document
  and paste location. Existing text and checked items stay intact.
- Add the app to this repository with no DID, publisher key or update feed, so no release goes out with it.
  It reaches Home through the App Store once a person makes its first release, which Mint signs
  (`pnpm app publish shortcuts --first`). Home and the dashboard don't change.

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
interrupted, malformed answer). Reload
after edits, try concurrent and denied saves, then paste the actual output in Docs and reopen it. Check the
production bundle, light and dark layouts, phone sizes, keyboard use and clipboard refusal.
