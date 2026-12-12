<!-- A copy of assistant-ui/board packages/cli/docs/wake-spike.md at 68e81599c94a41fff23ee25b99977cb351f69bf4: change it there, then pnpm -C packages/appos-cli sync:board. -->
# Waking an idle Claude Code session: Monitor or asyncRewake

Decided Nov 22, 2026, on Claude Code 2.1.330: a plugin-declared monitor on `board stream`. `asyncRewake` stays in the CLI as `board hook Wake`, not wired.

## What was run

An interactive session (driven through a pty) with the plugin loaded by `--plugin-dir`, a board on this machine, and the session left idle at its prompt. A task was then handed to the session's agent from outside (`board start KEY --agent <session id>`), which puts a `task.assigned` row on its events lane.

| | Monitor (`monitors/monitors.json` → `board stream --quiet`) | `asyncRewake` hook (`board hook Wake` on SessionStart and Stop) |
| --- | --- | --- |
| Starts without the model doing anything | Yes: the footer shows "1 monitor" at session start | Yes |
| The event reaches the idle session | Yes: "Monitor event: [{"seq":3,"board":"SP","type":"task.assigned",…" | Yes: shown as "Stop hook feedback" |
| It starts a turn while idle | Yes | Yes |
| Processes | One, for the session's life | One per triggering event; a second Stop starts a second waiter, so the CLI needs a lock |
| Survives a long idle | Yes | Only up to the hook's `timeout` (default 600 s, still enforced on `asyncRewake`) |
| After a failed turn | Still running | No new waiter until the next Stop |
| The person can see and stop it | Yes ("↓ to manage") | No |
| Label on the event | "Monitor event" with the monitor's description | "Stop hook feedback" |

## Why the monitor

It is one process that lives as long as the session, it needs no re-arming, and the person sees it. `asyncRewake` works, and would be the choice if monitors went away, at the cost of the lock, the timeout and the misleading label.

## Limits

- Not verified here: what the model does with the event. The test session could not sign in from the sandbox it ran in, so each woken turn ended at the sign-in error. That the turn starts was seen both ways.
- A plugin monitor does not start under `claude -p`, and needs Claude Code 2.1.310 or later. Headless runs and other harnesses read events with `board events` or the MCP tool `events` at the end of a turn. A harness that hosts Claude Code and doesn't start plugin monitors (T3 Code) gets no events while idle: nothing tells the agent to run a stream itself (README, "How events reach a session").
- Every line a monitor prints starts a turn. An agent's `board stream` prints no start line, so a session start costs none.
- Codex has neither: its plugin configures the MCP server and tells the session to call `events` when a turn ends. Codex was not installed on the build machine, so its plugin files are untested.
- SessionEnd has a 1.5 s default budget in Claude Code (the plugin asks for 3 s) and none on a crash. The board decides from heartbeats; SessionEnd only makes it faster.
