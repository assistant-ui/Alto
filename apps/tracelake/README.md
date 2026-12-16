# Tracelake

`apps/tracelake` (did:web:appos.assistant-ui.workers.dev:apps:tracelake) keeps your coding agents' sessions (Claude
Code, Antigravity CLI) as the agents wrote them, byte for byte, and reads each one as an ATIF v2.0 trajectory (Harbor's
Agent Trajectory Interchange Format, the RFC 0004 draft). The raw files are the record; ATIF is made from them each time
a session is read, so a better converter needs no re-import.

- **The CLI** (`cli/tracelake.ts`, `pnpm exec vite build -c apps/tracelake/cli/vite.config.ts` builds it into one file): the app carries it (manifest
  `appos.cli`), published beside its DID document at `https://appos.assistant-ui.workers.dev/apps/tracelake/tracelake.mjs`.
  The page's Import (top bar, and the empty list) shows one line to paste into a terminal, with nothing installed but
  Node: it puts `tracelake` in `~/.local/bin` and runs `tracelake login <this file's address>`. That signs in to this
  file alone: it prints a link and a code, the file's owner approves on appOS's page
  from any device, and it reaches only the file's `/api`. An agent can run it with no terminal and no browser, and its
  owner approves the link it prints; the Accounts page (the avatar's menu, Manage accounts) lists it, where the owner signs it out. On a host that doesn't
  offer that (a personal host), it is the host's own CLI sign-in for the app. Then `tracelake import [--since 14d]`,
  safe on a schedule, with no one there. It finds the agents' session files (with Claude Code's sub-agent logs and saved
  tool outputs), newest sessions first, and sends each file's new bytes as zstd frames at the offset the file holds, so
  a rerun sends nothing new and a stopped run resumes.
- **The file** (`backend/`): one blob per raw file (`env.appos.blobs`, appended frame by frame) and a row per file and
  session in its SQLite, summarized as lines arrive (title, folder, model, tokens). The page's Statewire state is the
  session list. A file starts with 1 GB of room for blobs (two weeks of one busy machine's Claude
  Code sessions is about that, compressed); as it fills, its owner gets Make room on the page (`appos.requestStorage`,
  up to 20 GB in the cloud). The CLI stops cleanly when the file is full, and the next run goes on. Delete on a
  session's page (its machine's importer, or the owner) frees its room for good: imports skip it after.
- **The converters** (`packages/atif`): Claude Code and Antigravity CLI to ATIF, with Harbor's converters' mappings
  (Apache-2.0). The page (`src/viewer.tsx`) fetches a session's raw files and converts them in the browser; the MCP
  `session` tool converts them in the file. Both pick and read the files with `backend/src/read.ts`.
- **Agents** (the file's address + `/mcp`, read-only): `sessions { limit? }` lists the sessions, newest activity
  first, and `session { machine, agent, session, from?, limit? }` answers one as an ATIF document, steps from `from`,
  at most `limit` (50 unless given) and about 80 KB of them, with `more` and `next` to continue. Sub-agents' logs are
  read only once the window passes the session's own steps; a session over 16 MB raw is refused. Anyone on the file
  lists the sessions; only the owner and editors read one.
- **Routes** (the file's `/api`; `backend/src/index.ts`):
  - `GET /api/files?machine=<m>`: what the file holds from that machine (the CLI's resume point). Anyone on the file.
  - `POST /api/append?machine&agent&path&offset`: one zstd frame of a file's bytes (owner and editors).
  - `GET /api/session?machine&agent&session`: a session's files (`key`, `path`, `size`, `stored`). Owner and editors only.
  - `GET /api/raw/<key>`: one file's blob, as zstd frames. Owner and editors only.

Release: `pnpm app publish tracelake` (key `~/.config/appos/keys/appos-tracelake.pem`), which puts the CLI in the build and
uploads it to the App Store.
Install: `https://appos.assistant-ui.workers.dev/?install=/apps/tracelake/tracelake.swbn`.
