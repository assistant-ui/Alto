# Tracelake

`apps/tracelake` (did:web:alto-os.com:apps:tracelake) keeps your coding agents' sessions (Claude
Code, Antigravity CLI) as the agents wrote them, byte for byte, and reads each one as a trajectory (`@assistant-ui/trajectory`'s
format). The raw files are the record; the trajectory is made from them each time a session is read, so a better converter needs no re-import.

- **The CLI** (`cli/tracelake.ts`, `pnpm exec vite build -c apps/tracelake/cli/vite.config.ts` builds it into one file): the app carries it (manifest
  `alto.cli`), published beside its DID document at `https://appos.assistant-ui.workers.dev/apps/tracelake/tracelake.mjs`.
  The page's Import (top bar, and the empty list) shows one line to paste into a terminal, with nothing installed but
  Node: it puts `tracelake` in `~/.local/bin` and runs `tracelake login <this file's address>`. That signs in to this
  file alone: it prints a link and a code, the file's owner approves on Alto's page
  from any device, and it reaches only the file's `/api`. An agent can run it with no terminal and no browser, and its
  owner approves the link it prints; the Accounts page (the avatar's menu, Manage accounts) lists it, where the owner signs it out. On a host that doesn't
  offer that (a personal host), it is the host's own CLI sign-in for the app. Then `tracelake import [--since 14d]`,
  safe on a schedule, with no one there. It finds the agents' session files (with Claude Code's sub-agent logs and saved
  tool outputs), newest sessions first, and sends each file's new bytes as zstd frames at the offset the file holds, so
  a stopped log import resumes. Other files travel whole. If imports overlap, only the latest to start a whole
  file can finish it. The next import resends older whole files once to replace any overlapping frames.
  It imports under the hostname at its first import, kept in its config for each file (a Mac's hostname changes with its network); a file it hasn't imported into takes the first name
  kept there, and one that refuses a name takes the hostname on the next run. `--machine <name>` says another.
- **The file** (`backend/`): one blob per raw file (`env.alto.blobs`, appended frame by frame) and a row per file and
  session in its SQLite, summarized as lines arrive (title, folder, model, tokens). The page's Statewire state is the
  session list. A file starts with 1 GB of room for blobs (two weeks of one busy machine's Claude
  Code sessions is about that, compressed); as it fills, its owner gets Make room on the page (`alto.requestStorage`,
  up to 20 GB in the cloud). The CLI stops cleanly when the file is full, and the next run goes on. Delete on a
  session's page (its machine's importer, or the owner) frees its room for good: imports skip it after.
- **The converters** (`@assistant-ui/trajectory/convert`): Claude Code and Antigravity CLI to trajectories. The page (`src/viewer.tsx`) fetches a session's raw files and converts them in the browser; the MCP
  `session` tool converts them in the file. Both pick and read the files with `shared/read.ts`.
- **Agents** (the file's address + `/mcp`, read-only): `sessions { from?, limit? }` lists the sessions, newest activity
  first (100 unless given), with `more`, `next` and `total`, and `session { machine, agent, session, from?, limit? }` answers one as a trajectory document, steps from `from`,
  at most `limit` (50 unless given) and about 80 KB of them, with `more` and `next` to continue. Sub-agents' logs are
  read only once the window passes the session's own steps; a session over 16 MB raw is refused. Anyone on the file
  lists the sessions and reads one; a viewer's is redacted.
- **Viewers read redacted** (`backend/src/redact.ts`): the owner and editors read a session as the agent wrote it. A
  viewer (someone added as one, or anyone who opens a "can view" link) reads it with secrets and personal details
  taken out as the file answers, by TraceHub's rules (`apps/tracehub/upstream`): tokens, keys, passwords, cookies,
  emails, phone numbers, street addresses and home folders become placeholders such as `[secret:github-token]`. The
  stored files don't change. The rules are patterns, so a secret that looks like nothing gets through, and the rest of
  what the agents saw (prompts, code, tool output) is shown: share a file with people who may read that. The session
  list (titles, folders) is the same for everyone on the file.
- **Routes** (the file's `/api`; `backend/src/index.ts`):
  - `GET /api/files?machine=<m>`: what the file holds from that machine (the CLI's resume point). Anyone on the file.
  - `POST /api/append?machine&agent&path&offset&upload`: one zstd frame (owner and editors). For files sent whole, `upload` identifies the same upload on every frame. Logs omit it.
  - `GET /api/session?machine&agent&session`: a session's files (`key`, `path`, `size`, `stored`), and `redacted` for a viewer. Anyone on the file.
  - `GET /api/raw/<key>`: one file's blob, as zstd frames; for a viewer, its redacted text (`text/plain`), and 403 for an agent's database (`.db`, `.db-wal`: binary, so it can't be redacted). Anyone on the file.

Release: `pnpm app publish tracelake` (Mint signs it), which puts the CLI in the build and
uploads it to the App Store.
Install: `https://appos.assistant-ui.workers.dev/?install=/apps/tracelake/tracelake.wbn`.
