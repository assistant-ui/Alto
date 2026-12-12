<!-- A copy of assistant-ui/board packages/cli/docs/testing.md at 68e81599c94a41fff23ee25b99977cb351f69bf4: change it there, then pnpm -C packages/appos-cli sync:board. -->
# Test the board CLI and plugin

Three levels. Each stands alone; do them in order and stop where something fails.

## 1. On this machine, 2 minutes, changes nothing of yours

```sh
cd ~/code/board && git checkout main && git pull
pnpm install && pnpm --filter @agentbase/board test     # 0 failing
packages/cli/scripts/try.sh
```

`try.sh` starts a board on this machine, attaches to it, and plays a session through the plugin's hooks. Read the output top to bottom; the things to see:

- "Attached My board (ME)" and the board's routing rule.
- `board agent list`: the session, "connected".
- `board show ME-1`: two steps, the second "user.ask (on you)".
- `board presence`: "cli working" while the sub-agent runs.
- `board events`: the answer arriving as a `step.outcome` event.
- A line starting `{"decision":"block"`: the Stop hook holding the stop until the answer is handled.
- The last `board show ME-1`: Final review, both steps `[x]`, the sub-agent's run "ended".
- The last two `board presence`: "waiting on them", then "none connected".

## 2. A real Claude Code session, 5 minutes, changes nothing of yours

```sh
packages/cli/scripts/wake-check.sh
```

It opens Claude Code with the plugin loaded from the checkout (not installed), on its own board. Type `hi`, then wait about 30 seconds without typing. A task is handed to the session from outside. You should see "Monitor event: …" appear by itself and the session start working: it reads the task, adds a note, finishes it. Type `/exit`. The script prints PASS or FAIL.

This is the one thing the build could not check: the build's own test session could not sign in, so it saw the session wake but not what the model did.

## 3. Your real setup, against a cloud board

```sh
packages/cli/scripts/install.sh      # `board` on your PATH, the Claude Code plugin installed
board login '<url>'                  # opens a code page where the board's host signs people in; approve it
board whoami '<url>'
```

Then create a board in the app (appOS → Board → New in the Open sheet → Create a board), open "Connect an agent" in its header, copy the URL, and run the one-command check:

```sh
packages/cli/scripts/cloud-check.sh '<url>'
```

It attaches the board in a config directory of its own, files one task, plays an agent session on it (register, start, steps, a question and its answer, the events stream, the held stop, presence, session end), completes the task, and prints one `ok` or `FAIL` line per check, then PASS or FAIL. About 20 seconds. A board that was never set up gets the name "Test" and the prefix TST. It passed against a board actor in the local appOS cloud stack (the real workers, the real token trade); it has not run against the deployed cloud, because that needs your sign-in.

Then attach it for real:

```sh
board attach '<url>'                 # prints the board's name, your role, its routing rule
board tasks
```

Open Claude Code in any repository and check, from another terminal:

| Do | Expect |
| --- | --- |
| `board agent list` | The session, "connected", "(this session)" absent because you are outside it |
| Tell the session: "file a task on the board for what you are doing and start it" | `board tasks` shows it In progress |
| `board step add <KEY> --type user.ask 'Test question?'` then `board step answer <KEY> <N> yes` | The idle session wakes ("Monitor event") and closes the step with a result |
| Tell it to launch a sub-agent whose description ends with "(<KEY>)" | `board show <KEY>` shows a run on a step, "running", then "ended" |
| The app's board | Your agent's dot is on; the task shows the agent |
| Quit the session | `board agent list`: "gone". `board tasks`: "needs you: its agent is gone". A new session in the same directory is offered `board agent adopt <id>` |

What can go wrong, and what it prints:

- `refused (not-started)`: open the board once in the app.
- `refused (not-member)`: you are not on that board; join with its share link in the app.
- `refused (pending_approval)`: a shared board from before appOS's Share sheet; its owner opens it once in appOS, which moves its access to appOS.
- `Not signed in to <host>. Run: board login <host>`.

Undo: `claude plugin uninstall board@agentbase`, `npm unlink -g @agentbase/board`, `rm -rf ~/.config/board`.

## Codex

Never run. `docs/codex-smoke.md` is the first run, step by step.
