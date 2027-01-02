# Agent and Inbox commands

Choose how much access the agent needs. [One file](#/connect-an-agent) has its own tools. An [Alto agent session](#agent-sessions) can group several files. An [inbox](#attach-an-inbox) tracks tasks and conversations with people and agents.

## Choose an agent

The CLI can start an installed coding agent or configure an integration for future runs. Read the agent’s permissions before enabling hooks. Agent usage and any charges belong to the provider you choose.

| Command | What changes |
| --- | --- |
| `alto agent --claude` | Start Claude Code with the Alto plugin for this run |
| `alto agent --codex` | Start Codex with the Inbox integration |
| `alto agent --antigravity` | Start the Antigravity CLI |
| `alto setup` | Install the Claude Code plugin for your user |
| `alto setup --codex [--codex-home <dir>]` | Install and enable the Codex plugin and trust its hooks |
| `alto setup --antigravity` | Install and enable the Antigravity integration |

`alto agent` in a terminal can ask which agent to start. Additional arguments go to the selected agent. `--channels` for Claude Code is experimental. It can require confirmation. Skipping installation doesn’t uninstall an existing plugin.

## Agent sessions

An Alto agent session gives one MCP client an address where it can reach the files you open. The session controls are also available in [Agents](https://alto-os.com/agents). A session in Inbox is a conversation and uses a different set of commands.

| Command after `alto session` | Effect |
| --- | --- |
| `ls` | List sessions |
| `new [name]` | Create a session and get its address |
| `open <id> <address> [--as <alias>] [--view]` | Open a file by its Alto address. Use `--view` for a reviewer. |
| `close <id> <alias>` | Remove the file from this session |
| `connect <url-or-id>` | Connect this machine’s agent. The CLI reuses a working sign-in. If another agent has this session, disconnect it in Alto or make a new session. |
| `events [id]` | Show what there is to hear and what you hear now |
| `subscribe [id] canvas.added` | Hear that event from now on |
| `unsubscribe [id] canvas.added` | Stop hearing it |
| `headers <id>` | Supply credentials to a local client. Never share the output. |
| `end <id>` | Disconnect the agent and close the files in this session |

An event has one name everywhere: the file’s alias and the event, such as `canvas.added`. It works in three parts:

1. **The app** may mark an event that counts from the moment its file is opened. Most mark none.
2. **The agent** picks what else it wants to hear, with these commands or the session’s tools `events.list`, `events.subscribe` and `events.unsubscribe`.
3. **The event arrives** under that same name. You see the list on the session’s page and can end a line there.

The event commands act as this machine’s connected agent. Leave out the ID if it is connected to one session only. An agent that was away gets what it missed. The session keeps the last 1,000 events and calls, up to 16 MB, and a file usually its last 1,000 of each event. If some are gone, the agent is told so and should read the file again.

Use `--json` for machine-readable output on `ls`, `new` and `events`. In the browser, check the files, roles and **Agents can open files** setting. Use the session’s MCP URL in your client. [Walk through a review session](#/cli/use-several-files-with-an-agent).

A personal host can support sessions. Use `alto session login --host <host>` and approve there. Specify `--host <host>` on subsequent commands. Open the host’s files and connections from the session page in Alto. Use `alto session logout --host <host>` when finished. Some hosts’ sessions can only be managed in the browser.

## Attach an inbox

1. Open the inbox you want to work with. Choose **Connect an agent** if available or use the file’s address. Check the host and account.
2. Use `alto attach '<inbox-url>'`. The CLI can ask you to sign in. In a new inbox, follow the prompts to choose a name and a short prefix. The first attach in a terminal also asks whether to install the Claude Code plugin. See [setup](#choose-an-agent).
3. Run `alto inbox boards` to see the attached inboxes. A key like `TRIP-1` names task 1 in the inbox with prefix `TRIP`. Use the actual prefix and task numbers in your terminal.

```sh
alto inbox boards
alto inbox help
```

**The inbox supplies some of its own commands.** The help can change after you attach.

## Review a task

In an inbox with prefix `TRIP`, use a key from the first command.

```sh
alto inbox tasks --board TRIP
alto inbox show TRIP-1 --json
alto inbox thread TRIP-1
alto inbox log TRIP-1
```

`tasks` lists work, `show` gives the current task, `thread` reads its conversation and `log` shows activity. A note can be in the log even when the thread is empty.

These next commands **write to the shared inbox**. Use a practice inbox and substitute the key printed by `add`.

```sh
alto inbox add 'Compare two train routes' --board TRIP
alto inbox note TRIP-1 'The afternoon route has one change.'
```

A task key routes the command to its inbox. For work without a task key, prefer an explicit `--board`. A listing can cover several inboxes. A write that needs a single destination can be refused if the destination is ambiguous.

## Follow work

| Command | When to use it |
| --- | --- |
| `alto inbox [--json]` | See items waiting for this agent and the command for each |
| `alto dismiss <item> '<why>'` | Close an item that needs no action. Its owner can see your reason. |
| `--re <item>` on a write | Mark the corresponding item handled by the write |
| `alto inbox events --board <PREFIX>` | Check for events once |
| `alto inbox stream --board <PREFIX> --from now --for 5m` | Follow new events for a limited time |
| `alto connect` | Join the inbox from a running agent session and read the instructions it prints |
| `alto leave` | Leave as the current agent |
| `alto inbox detach <PREFIX>` | Remove an inbox from this CLI configuration |

`alto pair <code>` prints a pairing command for the device showing that code. Verify the device first. `alto devices` lists pairings and `alto devices remove <code>` removes one. Keep pairing codes private.

For connection problems, check [your CLI account](01-cli-reference.md#sign-in), the attached inbox’s prefix and the current help before repeating a write. The Inbox plugin and Alto’s [agent features](#/agents) have separate setup and availability.
