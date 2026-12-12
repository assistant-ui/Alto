# Bakeoff

`apps/bakeoff` (did:web:appos.assistant-ui.workers.dev:apps:bakeoff) runs a coding agent on a prompt and shows what it
built, for reading where our docs and APIs trip agents up. You write a prompt and pick an agent (Claude Code for now)
and its model; a runner takes the run, and the agent starts in a fresh empty repository with one empty commit and runs
on exactly that prompt to its end. Whatever it left uncommitted is then committed, and the run's page shows its files as
a tree beside each file whole, in color (from an empty start, that is the whole diff; lockfiles, generated files and
files past 400 lines start collapsed), its commits, and its output as a conversation drawn with assistant-ui: what the
agent said in Markdown, and each tool call with its result.

- **The file** (`backend/`): the runs live in its SQLite; the page's state is every run's row, and a run's output,
  files and commits are a keyed Statewire document the page asks for when it opens the run (`open(id)`). Runners and
  agents use its MCP tools: `start`, `list`, `get`, and a runner's `claim`, `log`, `add_files` and `finish`, waking on
  `queued` with `wait_for_events`.
- **The runner** (`runner/runner.ts`, `pnpm bakeoff:runner` builds it into one file): an agent on the file signed in
  as the appOS CLI is, which runs each run in a Docker container that sees only the run's folder and the internet. A
  firewall set before the agent starts (`runner/sandbox.sh`) refuses this machine, its LAN, its tailnet and
  host.docker.internal, and the agent runs as an unprivileged user with every capability dropped, so it can't undo it.
  Its only credential is the agent's token. What it built is read in a second container with no network
  (`runner/collect.mjs`); nothing of a run's is read on the machine itself.

In the App Store. Release: `pnpm app publish bakeoff` (key `~/.config/appos/keys/appos-bakeoff.pem`) uploads it.
Install: `https://appos.assistant-ui.workers.dev/?install=/apps/bakeoff/bakeoff.swbn`.
