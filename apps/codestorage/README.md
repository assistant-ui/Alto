# Forge

Called CodeStorage until Dec 22, 2026: its folder, DID, feed, stored keys and git agent keep that name.
`apps/codestorage` (did:web:alto-os.com:apps:codestorage,
DID document `workers/dashboard/public/apps/codestorage/did.json`) is git in Alto: each file
is one repository, and the file's LiveWorker (`alto.actors.Repo`,
`apps/codestorage/backend/`) is its git server. The repository is a bare git
repo whose files (refs, objects, packs) live in the LiveWorker's own SQLite
in 1 MB parts (`backend/sqlfs.ts`), written through isomorphic-git
(`shared/git.ts`).

- **Git from anywhere:** once the file's owner opens it to the web
  (`alto.openWeb`, Alto's own prompt),
  stock git reaches `fetch()` at the file's address plus `.git`:
  `git clone https://appos.assistant-ui.workers.dev/simon/new-repository.git`
  (folders and spaces percent-encoded: `…/simon/My%20Work/Engine%20room.git`;
  the Clone page adds a folder name to `git clone` when the name has spaces).
  Rename or move the file and the URL changes: `git remote set-url origin <new>`.
  Files on other hosts have no address, so no clone URL yet: Download bundle.
  Fetch and clone speak protocol v2 (git 2.26+, or `-c protocol.version=2`);
  push is receive-pack, its pack stored as it came, refs moved by
  compare-and-swap in one transaction (`backend/smart-http.ts`). Bodies
  are read with a cap, gunzipped as they stream (`backend/body.ts`): a push
  up to 99 MB, its pack streamed into storage as it comes (past it, refused
  in git's words), a fetch's
  negotiation and the app's own calls up to 8 MB, an upload part 1 MB; past
  it, 413, so a small gzip bomb stops at the cap. A pushed file may be up to
  100 MB: past 16 MB it's hashed as it inflates, never held whole, and clones
  get it as it's stored; the app doesn't show it.
- **Members, signed in:** a repository nobody opened to the web clones for
  its members through Alto's own sign-in. Once per machine,
  `node scripts/alto.mjs git-setup` (or `alto git-setup`) points git at
  `alto git-credential`; the first clone of each file opens Alto to allow
  git there, and the helper keeps and refreshes that file's token.
  The token is the file's: the person's role, capped
  on every request, listed and revoked in the Share sheet.
- **Auth:** git access tokens each member makes in the app (Clone → Git
  access tokens), per repository, stored hashed and shown once, given as the
  HTTP password (any user name). Owners and editors push; viewers fetch (a
  viewer's push gets git's "remote error: You can fetch from this repository,
  not push to it."). A token belongs to the one repository that made it: a
  duplicate of the file starts with none of its tokens, and one made before
  tokens were tied to their repository works nowhere (make a new one). A
  token is deleted when revoked or when its person loses access to the file,
  so adding them back later brings none of their old tokens back. The owner
  sees everyone's tokens under Clone and can revoke a person's all at once. No
  token, a wrong one, or no access: the same 401 with
  a Basic challenge as an address that names nothing. A CLI signed in by
  device login uses git at the file's CLI URL with its app token
  (`http.extraHeader`). The app's own calls (`/api/…`) are on the signed-in
  path only.
- **Settings from a CLI or agent:** git can't set the name, the description
  or the default branch, so a caller signed in by device login sends these
  to the file's CLI URL (`<origin>/api/cloud/cli/app/<DID>/actor/<id>`) plus
  the path, with its app token (`Authorization: Bearer <app token>`). Bodies
  are JSON. Owners and editors write; a viewer's write gets 403 `forbidden`.
  - `GET /api/refs`: `{ head, branches: { <branch>: <commit> }, name, description, role }`,
    for anyone on the file.
  - `POST /api/name` `{ name }`: the repository's name (whitespace collapsed,
    up to 80 characters). Answers `{ name }`.
  - `POST /api/description` `{ description }`: About's text (whitespace
    collapsed, up to 350 characters; empty clears it). Answers `{ description }`.
  - `POST /api/default` `{ branch }`: the default branch, the HEAD a clone
    checks out. An existing branch only, else 400. Answers `{ ok: true }`.
- **The app** reads and writes the server's repository (`src/server.ts`), laid
  out like a code host's repository pages. Code: the home page with the
  branch picker, the latest commit, each file and folder with the commit that
  last changed it, the README rendered under them (`src/markdown.ts`, HTML
  through an allowlist), and About (description, languages by bytes,
  contributors); folders with breadcrumbs; files with line numbers,
  highlighting, Raw, Copy and their history; edits, uploads and deletes
  collected as changes, one commit (kept on this device; a commit stops once, naming them,
  if a commit since changed a path under them). A first commit stops if a push
  started the repository on another branch. Commits by day, with diffs. Branches.
  Insights: commits over time, contributors, languages (`src/insights.tsx`).
  Clone (the URL with Copy, Make clonable, tokens), Repositories. If a temporary
  error interrupts a background refresh, Repositories keeps both lists as they
  were. If you open Repositories yourself, the same error comes with Try again.
  The read queries behind these (each row's last commit, a path's history, activity,
  languages) live on `Repo` and run on the server. A request through Alto carries
  1 MB at most, so bigger uploads go up in parts. A file from v1 keeps its repository
  on this device (IndexedDB, `src/store.ts`, only a cache: Safari wipes it at
  every quit). When it is opened signed in, Alto moves the file to the person's host
  under the same id. If they own it and the file there is empty, the app
  uploads its history (a bundle, in parts) and name, reads them back
  (`src/move.ts`), and only then deletes the copy on this device. It tries
  again on each open until that is done. Signed out, the repository stays on
  this device. A move that fails keeps
  it here and reports `move-to-server-failed` with only the step that failed
  (`send`, `read-back`, `mismatch-branch-count`, `mismatch-commit`,
  `mismatch-default-branch`, `finish`). The v1 path goes Jan 12, 2027.
- Install: `https://appos.assistant-ui.workers.dev/?install=/apps/codestorage/codestorage.wbn`.
  Release: `pnpm app publish codestorage` has Mint sign the next build with
  the key it holds for the app and uploads it to the App Store.
