# TraceHub

`apps/tracehub` (did:web:alto-os.com:apps:tracehub, DID document
`workers/dashboard/public/apps/tracehub/did.json`) is a TraceHub host of your own: each file is one host, and a person's home file,
`…/<handle>/TraceHub`, is the address `tracehub setup` asks for. The tracehub CLI signs in to that file through
Alto's OAuth (its client document is `https://tracehub.aui.dev/cli/appos-client.json`) and uploads, retracts and
reads at the file's address with the hosted API's own routes (`backend/index.ts`): `PUT
/repos/<owner>/<repo>/traces/<id>/sessions/<name>` (gzipped: Alto takes 1 MB a request), `PUT
…/commits/<sha>/traces/<id>`, `DELETE …/traces/<id>`, and `GET /t/…` and `/c/…` with `.json`.

- **Who:** as on tracehub.aui.dev, a repository's traces are for people with write, maintain or admin access to it on
  GitHub (`backend/access.ts`), asked as each caller through Alto's GitHub (`alto.connections.github` in the manifest), among
  the people the file is shared with. Uploading also needs the owner or editor role in the file, and only who uploaded a session replaces or retracts it. When the page opens, Alto
  asks you to connect GitHub if you haven't, and asks once whether TraceHub may use it. Without a GitHub App there are no pull request pages, checks or attached context.
- **Room:** traces are kept in the file's own storage, which the cloud caps at 256 MB. A full host refuses every
  upload with a 507 that says what to do. Its owner frees room on the page: the home list shows them every repository
  with what its traces take, those they can't read on GitHub too, and a repository's page has Delete on each trace and
  Delete all (`DELETE /api/repos/<owner>/<repo>/traces[/<id>]`, the owner's alone), which takes the traces the page
  listed and leaves one uploaded since. A delete takes every session of the trace, whoever uploaded it, and its commit
  links, and leaves nothing in its place, so the room is free again; its uploader may upload it again. In a repository
  the owner can't read, they see each trace's id, uploader and date, not its title or sessions. The CLI's retraction
  is narrower: it replaces only the caller's own sessions, each with a tombstone that keeps its place.
- **The CLI:** the app serves the tracehub CLI (`alto.cli`) at
  `https://appos.assistant-ui.workers.dev/apps/tracehub/tracehub.mjs`, and the page shows the line that installs it
  and runs `tracehub setup --host <the file's address>`. `cli/vite.config.ts` builds it into one file from
  assistant-ui/tracehub's src/ at the commit `upstream/` is copied from (it needs that checkout, `TRACEHUB_REPO`,
  default `~/code/tracehub`), with `TRACEHUB_BUNDLE` naming its version and that URL: its Git hooks run the file, and
  `tracehub upgrade` downloads it again from the app, never from npm. It keeps the sign-in above (the browser, once).
- **TraceHub's own code:** the trace format, redaction and storage are copies from assistant-ui/tracehub in
  `apps/tracehub/upstream/` (`pnpm tracehub:sync [<commit>]`; change them there). Storage runs on the file's SQLite
  (gzipped, in 1 MB parts) and redacts on write and read as the hosted Worker does. A trace shows as Tracelake shows a
  session: each of its sessions turned into a trajectory (`@assistant-ui/trajectory`'s `fromTracehub`) and drawn with its transcript, under the
  Alto person who uploaded it. Its pages don't match tracehub.aui.dev's.
- Install: `https://appos.assistant-ui.workers.dev/?install=/apps/tracehub/tracehub.wbn`, or Get in the App Store.
  Release: `pnpm app publish tracehub` has Mint sign the next build, with the CLI in it,
  and uploads it to the App Store.
