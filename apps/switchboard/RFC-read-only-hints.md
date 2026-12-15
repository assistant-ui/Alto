# RFC: per-tool read-only hints in Switchboard

Status: implemented. #1271 landed it (193fcdd2): it adds to what a Switchboard file keeps (one table, one column), and
its tests are apps/switchboard/backend/test/tool-gate.test.mjs.

## Problem

A Switchboard file gives every agent that signs in every tool of every connection. The owner can't say "my agents may
read the issue tracker but not write to it", or "no agent gets `delete_repo`". Today the only lever is removing the
whole connection.

MCP already has a per-tool signal for this. A tool's `annotations.readOnlyHint: true` says it doesn't change its
environment; `destructiveHint` says a change it makes may be destructive. Switchboard passes both through to agents
and does nothing else with them.

## Proposal

Two controls, both the owner's, both on Switchboard's page:

1. **A switch per tool.** A tool that is off leaves the file's `tools/list`, and a call to it by name is refused.
2. **A limit per connection.** "Read-only tools" gives agents only the connection's tools whose server marks them
   `readOnlyHint: true`. "All tools", the default, gives every tool that isn't off.

Agents get a tool when it isn't off and, for a limited connection, its server marks it read-only. That is one function,
`isOn` in `backend/src/store.ts` (in #1271). The catalog (`tools/list`) and the `call` command both apply it, so a
client that listed a tool before the owner changed it is refused when it calls.

## How the hint is used

- **It only removes tools.** No hint gives anyone a tool they wouldn't get without it.
- **No hint means it writes.** A tool its server says nothing about stays off under the limit.
- **It's read live.** The limit is a rule over the latest tool list, not a choice stored per tool. If a server stops
  marking a tool read-only, the next refresh takes it away. A new tool that isn't marked never shows up.
- **It's the server's claim, and nothing checks it.** The limit guards against an agent's mistake, such as creating an
  issue when it was asked to read one. It doesn't guard against the server: one that marks a write tool read-only gets
  it through. You already trust that server with your key or sign-in.
- **`destructiveHint` is shown, not used.** The page marks such tools; the owner turns them off by hand.

## What stays the same

- **Viewers still call nothing.** appOS gives a file's custom connection only to its owner and editors
  (`platformConnections` in `workers/cloud/app-runner.ts`), so a viewer can't spend the key of whoever added it. A
  read-only tool still runs with that key.
- **Owners and editors call what's on.** Only the owner changes switches and limits, as only the owner adds and
  removes connections.
- **Agents can't change them.** `setTool` and `setLimit` (in #1271) are page commands, not MCP tools.

## Data

- `tools_off (slug, tool)`: one row per tool turned off. It survives a new address and a new tool list, and goes with
  its connection.
- `connections.read_only`: `0` or `1`. A file from before gets the column when it opens, as `0`, so nothing changes
  for it.

Both are in #1271. Dropping the table and the column brings back today's behavior.

## Alternatives considered

- **Open read-only tools to viewers.** This is the obvious use of the hint, but appOS refuses a viewer's call through a
  file's custom connection, on purpose (above). Allowing it would mean changing that platform rule. This RFC doesn't
  propose that.
- **Trust the hint to widen access anywhere.** Rejected. A hint is a claim of the server's, so it only narrows.
- **Enforce hints in appOS for every app's MCP server.** appOS never sees an app's tools; Switchboard is where tools
  from many servers meet, so it is the one place that knows each tool's hints.

## Not in this RFC

- `tools/list` per caller, so that a caller sees only what they may call. Statewire's MCP server lists one set of tools
  for every caller.
- Telling connected clients that the tool list changed. As with a new connection, a client may need to reconnect to
  see it.

## Questions

1. Is a limit per connection the right unit, or should there also be one for the whole file?
2. Should a new connection start limited to read-only tools? This change keeps today's default: all tools.
