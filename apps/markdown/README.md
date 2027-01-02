# Markdown

`apps/markdown` (did:web:alto-os.com:apps:markdown, DID
document `workers/dashboard/public/apps/markdown/did.json`) is a Markdown viewer and editor:
each file is one document, kept in its LiveWorker (`backend/index.ts`,
alto.actors.Doc) on the person's host. The page and the LiveWorker name the file
from the plain text of the first nonempty H1 near the start of the document. Signed out, a new file
lives on this device, in the app origin's IndexedDB under the live file id;
that storage is only a cache (Safari wipes it at every quit), so Alto
moves the file to the person's host the next time it opens signed in, and
its text goes into it. New makes a file; Import
or a dropped .md fills an empty one, else opens as a new file; Share opens
Alto's Share sheet, which takes an account.

Markdown reads character references once in link and image addresses and titles.
`[Find](https&#58;//example.org/?a=1&amp;b=2)` opens `https://example.org/?a=1&b=2`.
Remote images appear as links so opening the document doesn't fetch them.
A link containing only a remote image shows the image's alt text, its title
if the alt text is empty, or the link's address if both are empty.
If the image stands alone or Markdown drops the surrounding link,
the fallback label is “Image”.
An autolink such as `<https://example.org/?a=1&amp;b=2>` keeps the address as written.

What couldn't be saved stays in this browser until the file has it: the next page that
opens the document, or another tab as this one closes, puts it in over what the file
says by then. Lines that somebody else changed meanwhile stay, the typing right below.

In Edit, the line you're typing on stays in place when someone adds or removes
text above it, even if they also change text below it. If you've scrolled away
from the caret, the first line in view stays in place.

Long lines of code and wide tables scroll sideways on screen and wrap on paper.

Install: `https://appos.assistant-ui.workers.dev/?install=/apps/markdown/markdown.wbn`.
Release: `pnpm app publish markdown` has Mint sign the next build and uploads it to the App Store.

Agents reach a file on a host through its MCP server, at the file's address +
`/mcp` (`backend/index.ts`): `read` answers `{ text, rev }`, and `write { text,
rev }` (owner and editors) replaces the whole text only while the document is
still at `rev`, else it is refused as a conflict and the agent reads again.
`edit { old_text, new_text }` changes one piece of the text as it is now, by the
same rules as in IDE and Artifacts (`apps/shared/piece-edits.ts`).

Files shared by link before sharing took an account, `/f/<id>#k=<key>`, have no
owner: the link is the capability, and anyone who has it opens the document and
edits it live (`alto.liveText()`). No new ones are made here. The key stays in the fragment, so no server sees it.