# Switchboard

`apps/switchboard` (did:web:appos.assistant-ui.workers.dev:apps:switchboard) is one MCP endpoint for every tool your
agents use (AUI-721). A file holds your connections: remote MCP servers by URL, each signed in to, or given its key,
in appOS's own dialog (apps/docs/content/01-spec/10-connections.md). Any
agent that signs in at the file's address plus `/mcp` (appOS's OAuth, docs/oauth.md) sees every connection's tools as
`<connection>.<tool>`, and every call lands in the file's log and raises `called`.

- **The file** (`backend/`): connections, each one's tool list and the log live in its SQLite (`store.ts`). It holds
  no key: each connection is an appOS connection added for the file, and the file keeps its id. The owner adds,
  changes and removes connections; owner and editors call tools; viewers read. `switchboard.connect { name, url }`
  lets the owner's agent add a connection, which waits until the owner connects it on the page.
- **Connections** (`upstream.ts`): every kind answers `tools()` and `call()`. v1 has remote MCP servers, reached with
  `env.appos.connections.fetch` (`appos.connections: { custom: true }`, `appos.network: "none"`): appOS adds the key or
  sign-in, sends it to that server alone, and follows no redirect. A runner, for tools the cloud can't reach, is the
  next kind behind the same two calls.
- **A file from before** kept keys in its own SQLite. Opening it with this build deletes them (`store.ts` drops the
  old `key` column): each connection keeps its name, address and tools, reads as not connected, and its owner
  connects it again on the page.
- **Signing in** is appOS's standard MCP OAuth at the file's address, so any MCP client, or a CLI layer wrapping one,
  finds it unaided: 401 with `resource_metadata`, then RFC 9728 and RFC 8414 metadata, PKCE, and client metadata
  documents or dynamic registration. A box with no browser has two ways in: `claude mcp login <name> --no-browser`,
  where you paste back the address the browser on another machine ends on; or `appos attach '<address>'`, which signs
  in by device code, then `appos switchboard <connection>.<tool> --<arg> <value>`. Switchboard has no CLI of its own.

In the App Store. Release: `pnpm app publish switchboard` (key `~/.config/appos/keys/appos-switchboard.pem`) uploads
it. Install: `https://appos.assistant-ui.workers.dev/?install=/apps/switchboard/switchboard.swbn`.
