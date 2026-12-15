# Bakeoff

`apps/bakeoff` (did:web:appos.assistant-ui.workers.dev:apps:bakeoff) runs a coding agent on a prompt and shows what it
built, for reading where our docs and APIs trip agents up. You write a prompt and pick an agent (Claude Code, or
Antigravity where a runner has agy signed in), its model and effort; a runner takes the run, and the agent starts in a
fresh empty repository with one empty commit and runs on exactly that prompt to its end. Whatever it left uncommitted
is then committed, and the run's page shows its files as a tree beside each file's change, in color (from an empty
start, that is the whole diff; lockfiles, generated files and long files start collapsed), compared with the empty
repository or another run, its commits, and its output: the agent's own trace drawn with atif-ui, or for a run without
one, its log as a conversation drawn with assistant-ui.

- **The file** (`backend/`): the runs live in its SQLite; the page's state is every run's row, and a run's output,
  files, commits and trace are a keyed Statewire document the page asks for when it opens the run (`open(id)`). Runners
  and agents use its MCP tools (`backend/src/host.ts` lists them): `list`, `get`, `start`, `craft`, `play` and
  `answer`, and a runner's `claim`, `log`, `add_files`, `add_trace`, `add_app`, `progress`, `add_image` and `finish`,
  and the owner's `copy`. A runner wakes on `queued` over the file's event stream (statewire's events/stream).
- **The runner** (`runner/runner.ts`, its command line `runner/bin.ts`;
  `pnpm exec vite build -c apps/bakeoff/runner/vite.config.ts` builds it into one file): an agent on the file signed in as the appOS CLI is, which runs each run in a Docker container that sees only
  the run's folder and the internet. A firewall set before the agent starts (`runner/firewall.sh`) refuses this
  machine, its LAN, its tailnet and host.docker.internal, and the agent runs as an unprivileged user with every
  capability dropped, so it can't undo it. Its only credential is the agent's own. What it built, and its trace, are
  read in a second container with no network (`runner/collect.mjs`); nothing of a run's is read on the machine itself.
  That container and the runner's others (a convert run's seed and signing, a craft run's) have the sandbox's memory,
  CPU and process limits, and one still running after 5 minutes is removed with an error, since a run's files can make
  one wait for good (a git filter's command on `git add`).
  `bakeoff-runner copy <from> <to>` copies one file's ended runs into another.
- **Play** (a convert run): Play on a finished run queues a run that makes its files an appOS app. Its agent also gets
  appOS's kit read-only at `/appos` (`runner/kit.ts`: the docs, the SDK and two example apps), and the app it leaves
  in `dist/` is packed and signed in a container of its own (`runner/sign.mjs`), for the run's page to open.
- **Craft runs** (`backend/src/craft.ts`, `runner/craft.ts`): pick Craft and Bakeoff hands the prompt to
  [Craft Anything](https://github.com/storytold/craft-anything), which studies a web address (or nothing) and has
  Claude Code rebuild it. Clean room (what a visitor sees) is the default; Deep reads the target's own code. It runs on
  this computer's runner, which drives `craft-anything-cli mcp` in the run's container (the image has it and
  Chromium), shows its four steps, turns its questions and approvals into cards you answer on the page, keeps its check
  pictures, and on Ready signs the site it built as an appOS app you can open.

In the App Store. Release: `pnpm app publish bakeoff` (key `~/.config/appos/keys/appos-bakeoff.pem`) uploads it.
Install: `https://appos.assistant-ui.workers.dev/home?install=/apps/bakeoff/bakeoff.swbn`.
