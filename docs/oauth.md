# appOS as the OAuth server for agents

MCP clients, CLIs and git act as a person in one file. appOS (the dashboard) is their OAuth 2.1 authorization
server; each file's address is the protected resource. The person consents per file, on appOS's own page, and sees
and revokes each agent in that file's Share sheet. App code never sees a token: the platform checks it and stamps
the request as it stamps the shell's (`x-appos-user`, `-roles`, `-via`; `env.appos.caller()`, `env.appos.passport`).

A person's workspace is a resource too: one URL, `<origin>/<handle>/mcp`, for the files they attach to an agent
("Workspace" below).

Card: AUI-408 (Simon approved the design on 2026-11-26). Code: `cloud/oauth.ts` (pure rules), `cloud/agents.ts`
(a file's grants), `cloud/oauth-routes.ts` (the endpoints), `cloud/oauth-clients.ts` (registrations and client
documents), `src/pages/Authorize.tsx` (the consent page).

## Endpoints

The issuer is the dashboard's origin (the first of `APPOS_SHELL_ORIGINS`): `https://appos.assistant-ui.workers.dev`.

| | |
|---|---|
| `GET /.well-known/oauth-authorization-server` | RFC 8414 metadata: `code` only, PKCE `S256` only, `authorization_response_iss_parameter_supported`, `client_id_metadata_document_supported`, `token_endpoint_auth_methods_supported: ["none"]` |
| `GET /.well-known/oauth-protected-resource/<handle>/<path>` | RFC 9728 metadata for the resource `<origin>/<handle>/<path>`: `{ resource, authorization_servers: [<origin>], bearer_methods_supported: ["header"] }`. The same for every address, file or not ("Resources" below). The origin's own `/.well-known/oauth-protected-resource` (no path) is unchanged: it names accounts, for the device-login CLI path. |
| `GET /oauth/authorize` | The consent page (the SPA). Query: `response_type=code`, `client_id`, `redirect_uri`, `code_challenge` + `code_challenge_method=S256`, `resource`, `state`. |
| `POST /oauth/token` | Form. `grant_type=authorization_code` (`code`, `client_id`, `redirect_uri`, `code_verifier`, `resource`?) or `refresh_token` (`refresh_token`, `client_id`, `resource`?). Answers `{ access_token, token_type: "Bearer", expires_in: 3600, refresh_token }`. |
| `POST /oauth/register` | RFC 7591, JSON. Public clients only. 20 an hour per client IP. A registration no consent page used is dropped after a day. |
| `POST /oauth/revoke` | RFC 7009, form: `token` (a refresh token or an access token) and `client_id`. Ends the grant. Always 200. |
| `POST /oauth/device_authorization` | RFC 8628, form: `client_id` (`appos-cli`), `resource`, `device_name`. Answers `{ device_code, user_code, verification_uri, verification_uri_complete, expires_in: 1800, interval: 5 }`. "Device sign-in" below. |

The token, registration, revocation and device authorization endpoints and both metadata documents take no cookie and
no session, and answer CORS for any origin. The consent page's own calls are `POST /api/cloud/oauth/request { query }`,
`POST /api/cloud/oauth/device { user_code }` and `POST /api/cloud/oauth/decide { request, allow }`, same-origin with
the person's session.

## Clients

- **appOS's own clients** are built in with fixed ids (`APPOS_CLIENTS` in `cloud/oauth.ts`): `appos-git`, the git
  credential helper ("git" below), a native client on a loopback port. The consent page shows such a client as
  appOS's own, and Deny and errors go back to it. appOS's own tools never register themselves.
- **Client ID Metadata Documents.** A `client_id` that is an https URL (port 443, a public host, a path, no
  query, fragment, credentials or dot segments) is fetched once per cache lifetime: at most 16 KB, 5 s, no
  redirects, through the cloud's public fetch (no private or special-use hosts). Its `client_id` must be its own
  URL. Kept as its `Cache-Control: max-age` says, between 5 minutes and a day.
- **`appos-cli`** is appOS's own client for an app's command-line tool: it takes only the device grant (and refresh),
  has no redirect URI, and reaches files as `cli`. "Device sign-in" below.
- **Dynamic registration** is the fallback (`client_id` `dcr_…`). The consent page says such a client registered
  itself and appOS can't check its name. Deny ends on the page: its redirect URI is unverified (RFC 9700 §4.11.2).
- **Public clients only:** `token_endpoint_auth_method` `none` (absent means none). PKCE is the proof.
- **Redirect URIs** are https, or http on `localhost`, `127.0.0.1` or `[::1]`, and match exactly. A native client's
  loopback URI matches at any port (RFC 8252 §7.3). A client is native when its `application_type` is `"native"`,
  or when it gives none and returns only to loopback. An unknown client or a redirect URI it didn't register is
  refused on the page and never redirected to (RFC 6749 §4.1.2.1). Every other error goes back to the client with
  `iss` (RFC 9207).
- **`appos_via`** (`"mcp"`, `"cli"` or `"git"`) is appOS's extension in the client's metadata: how its requests
  reach the app (`x-appos-via`). Without it, a resource under `….git` is `git` and anything else is `mcp`.

## Resources

A resource is a file's address, or a URL under it: `<origin>/<handle>/<folders>/<name>[/<path inside>]`, for
example `…/simon/Work/Q4%20plan/mcp` or `…/simon/engine.git`. Segments are compared decoded and segment by segment,
ignoring case (as the Drive does). A token for `…/notes` works at `…/notes/mcp` and never at `…/notes-2`; one for
`…/notes/mcp`, the file's MCP server, works at exactly that path (docs/backend.md, "MCP"). One
trailing slash is dropped. Queries, fragments, empty segments and dot segments are refused.

The 401 and the resource metadata reflect the URL that was asked for and never look up the file. A file's
existence is for people who may know it, after they sign in. On the consent page, a resource that names nothing
and one that isn't shared with you get the same refusal (`invalid_target`).

## Tokens and grants

- **Each consent is one grant on the file.** It is kept on the file itself (its AppRunner's `agents` record), next
  to who holds a role there: the person, the client, the name shown, `via`, the role they held, the resource, and
  the authorization code or refresh token as SHA-256 hashes. A person keeps at most 20 grants on a file, and the
  least recently used goes first.
- **Codes** last 60 s and work once. A second redemption revokes the grant, along with every token it gave.
- **Access tokens** are platform JWTs: EdDSA with the platform key that signs app tokens, but of type
  `appos-file+jwt`, so neither passes as the other. Claims: `iss` (the issuer), `sub`, `aud` (the resource),
  `client_id`, `via`, `role`, `app` and `lw` (the file's DID and LiveWorker id), `gid` (the grant), `iat`, `exp`
  (an hour), `jti`. `role` is the person's role when it was issued, capped by the grant. Each request caps it again.
- **Refresh tokens** last 30 days and rotate on each use. A rotated-out one presented again revokes the grant
  (OAuth 2.1 §4.3.1). Codes and refresh tokens look like `ac.<file>.<grant>.<secret>` and `rt.<file>.<grant>.<secret>`.
  The `<file>` part tells the token endpoint whose runner holds the grant. They are opaque to clients.
- **Losing access ends it.** A person who leaves or is removed loses their agents' grants. Redeeming or refreshing
  for someone with no role left is refused and revokes the grant. A lowered role caps the next token. A file in Trash
  refuses all of it.

## At a file's address

The dashboard sends every request at `/<handle>/<folders>/<name>[/<path>]` that isn't a browser's page load (a
navigation; for a browser without fetch metadata, a GET for HTML with no Authorization) to the cloud's edge
(AppEntry `#atAddress`). A page load stays the shell's page. Requests with an `Origin`, `Sec-Fetch-Site` or `Cookie`
are refused (403 `browser`): pages never use tokens here.

- **No appOS token:** `401` with `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource<path>"`.
  At git's routes the resource is the repository (`…/<name>.git`), and `Basic realm="appOS"` follows. The answer is
  the same whether a file is there or not. There are two exceptions. Git's routes at a file its owner opened to the
  web ("Open to the web" in docs/backend.md) reach the app anonymously, as before, with the client's own
  `Authorization` (a Basic login of the app's) untouched. A GET or HEAD at a URL the file's LiveWorker signed, with no
  `Authorization`, reaches the one path it names ("Signed URLs" in docs/backend.md). Any other bearer is
  `invalid_token`.
- **No appOS token reaches app code**, nor an accounts one, however it is written. Only one well-formed credential
  signs in: `Bearer <token>`, or git's `Basic` with the token as its whole password or user. A file token is then
  git's or an agent's sign-in (below); a workspace token goes to the workspace, which refuses it anywhere but
  `<handle>/mcp` and `<handle>/agent`. Anything else that carries a JWT whose type starts with `appos-`, or whose
  issuer is this deployment, its app tokens' (`appos-cloud`) or accounts' (the `at+jwt` a device-login CLI holds), is
  `invalid_token`: in Authorization under any scheme, a tab for the space, two headers joined, `Bearer <token>` as a
  Basic password, base64url; in the query (`?access_token=`); in any other header (`cloud/token.ts` `jwtsIn`). A
  Basic login of the app's own, CodeStorage's git tokens and other issuers' JWTs still reach an app open to the web.
- **An appOS file token** (`Authorization: Bearer …`, or as git's Basic password or user) passes only when every one
  of these holds. If any fails, the answer is the same `401 … error="invalid_token"`:
  - the signature, type and lifetime check out, and `iss` is this deployment's origin;
  - `aud` is on that origin, and the request is `aud` or under it, segment by segment;
  - the path reaches, now, the file the token names (`app` and `lw`). A rename, a delete, or a new file at the old
    path breaks this;
  - the file's runner still holds the grant (`gid`), redeemed and live, for the token's person and client and for
    exactly the token's `aud`. That person must still hold a role there. If they don't, the grant is revoked on the
    spot and what it has open closes;
  - the path inside the file doesn't start with `_` (the platform's names).
- **What the app gets:** its class's `fetch()` at the path inside the file (`/mcp` is `onMcp()`'s, for a build that
  declares `appos.mcp`, and such a build's `GET /agent` the platform's: docs/backend.md, "MCP"), with the query, and the platform's stamp:
  `x-appos-user`, `x-appos-roles` (the lowest of the grant's role, the person's role now and the token's),
  `x-appos-via` (`mcp`, `cli` or `git`, as the grant says, never the token or a header) and `x-appos-grant`. An
  address never reaches the platform's own calls (`_openweb`, `_delete`, `_members`, `_links`, `_agents`, `_rpc`, …),
  and the runner's gates refuse any `via`, not just `cli`. A file token is not an app token: the shell's backend path
  and a CLI's URL refuse it. `caller()` and `passport` read the stamp; `caller()`
  leaves out the grant. `Authorization` and cookies never reach the app. Bodies are capped at 1 MB, as through the
  shell, except git's push at the repository (`POST …/<name>.git/git-receive-pack`): its pack streams to the app up to
  the limit the build declares for git, `appos.openWeb.maxBody` (CodeStorage: 100 MB), whether or not the file is open
  to the web, and is 413 past it. A build that declares none keeps 1 MB. SSE streams and WebSockets work.
- **What comes back:** the app's status and body, without `Set-Cookie` or any `x-appos-*`, with `Cache-Control: no-store`,
  `nosniff` and `Content-Security-Policy: sandbox; default-src 'none'`, since it is served at appOS's own origin. The
  dashboard keeps that policy on every answer from an address and never puts the shell page's policy in its place.
- **Expiry:** a token is good for an hour. An event stream opened with it ends when it expires. A WebSocket opened with
  it stays open past that hour, the way a person's own WebSocket outlives their app token. Revoking the grant, its
  eviction by a newer consent, or the person losing their role closes it at once (4403).
- **Revoking** a grant (RFC 7009, or the Share sheet's Revoke) refuses its tokens from the next request on.
  It ends the grant's event streams and closes its WebSockets with 4403: the runtime tags each socket with its grant
  (`appos.grant:<id>`) and closes those (`__apposCloseGrant`). The person's other connections stay. A person who
  loses their role loses their agents with them.

## Device sign-in

A CLI with no browser on its machine, or an agent with no terminal at all, signs in to one file with the device grant
(RFC 8628) (AUI-731). It needs nothing of the person but their approval, from any device they are signed in on, so an
agent can ask for its owner while they are away. Code: `cloud/oauth-routes.ts` (`deviceAuthorization`,
`deviceRequest`, `decideDevice`, the token endpoint's device grant), `cloud/oauth-clients.ts` (the `device` instance),
`src/pages/Authorize.tsx` (`/oauth/device`), `packages/appos-cli/src/file-grant.ts` (the CLI side).

1. The CLI asks: `POST /oauth/device_authorization` with `client_id=appos-cli`, `resource` (the file's address, or a
   URL under it: Tracelake asks for `…/<name>/api`), and `device_name`, what it is and where it runs ("tracelake on
   mini"). Only a client whose grant types include the device grant may (appOS's own `appos-cli`); a resource that
   isn't an address on this origin is `invalid_target`, and a workspace can't be asked for this way. The answer's
   `user_code` is 8 letters with no vowels (`BCDF-GHJK`); the code waits 30 minutes. At most 30 are started per client
   IP an hour, and 20 a minute at the edge.
2. The CLI prints `verification_uri_complete` (`<issuer>/oauth/device?user_code=…`, sent on to the page's origin) and
   the code, and polls the token endpoint every `interval` seconds with
   `grant_type=urn:ietf:params:oauth:grant-type:device_code`, `device_code`, `client_id`: `authorization_pending`
   while it waits, `slow_down` when asked again sooner, `access_denied` after Deny, `expired_token` once the code is
   spent or gone.
3. The person opens the link signed in (or types the code on `/oauth/device`). The page shows what the CLI said of
   itself, marked as its own words, the file, the part of it the resource is limited to (`Only: /api`), their role,
   and a warning to allow only what they started or asked their agent to. A code nobody issued, one already answered
   and an expired one are refused alike (`invalid_code`); a file not shared with them is `invalid_target`, as on the
   consent page.
4. Allow makes the file's grant, as the consent page's Allow does, except that its code is the device code itself
   (kept as its hash, redeemable only through the device grant, with no PKCE and no redirect URI, until the device
   code would expire) and it keeps `device`, the CLI's words. The next poll gets the file token and a refresh token, as
   for an authorization code. From then on it is an ordinary grant: its token reaches the file only at its resource and
   under it, its role is capped, its refresh tokens rotate, and a rename, a revoke or the person losing their role ends
   it.
5. The person sees it in the file's Share sheet and in Settings, Accounts, "Agents in your files" (below), and ends it
   in either.

The CLI keeps its tokens in `~/.config/appos/files/` (0600, one file per resource) and renews them under a lock, since
a refresh token used twice ends the grant. A host that offers device sign-in names `device_authorization_endpoint` in
its RFC 8414 metadata; a CLI uses its own host's CLI sign-in where it doesn't (a personal host today).

**Settings, Accounts** lists the person's agents in files on the appOS cloud, from either kind of consent:
`GET /api/cloud/oauth/agents` → `{ agents: [{ id, app, lw, file, name, device?, via, role, resource, at, used? }] }`, and
`DELETE /api/cloud/oauth/agents { app, lw, id }` ends one of their own as the Share sheet's Revoke does. The person's
`Workspace` keeps only which file and grant (at most 200, noted on Allow); each file answers for its own grant
(AppRunner `platformAgentOf`, `platformAgentEnd`), and one a file no longer holds is dropped from the list.

## The Share sheet

The Share sheet lists a file's connected agents under "Connected agents", for example "Claude Code · MCP · since
5:40 · Revoke". The owner sees everyone's, marked with whose they are. A member sees their own. A client that
registered itself is marked unverified. The sheet reads and revokes them through the shell-only platform call
`_agents` on the file (cloud: AppRunner `#agentsCall`):

| | |
|---|---|
| `GET …/actor/<id>/_agents` | `{ agents: [{ id, user, client, name, kind, via, role, resource, at, used? }] }`: the owner gets all, a member their own. No hashes or secrets. |
| `DELETE …/actor/<id>/_agents { id }` | Revokes one: the owner can revoke any, a member only their own (403 otherwise). It ends the grant's tokens and closes its WebSockets (4403) and streams. |

Only appOS's own sheet calls it. A CLI's or an agent's token is refused (403), and an app frame never reaches it,
because the shell's relay refuses it like `_delete` (`shellOnly`, src/lib/backend.ts). `_info` now also says `me`,
the caller's own id, so the sheet can tell your agents from others'.

## Workspace

One URL per person for agents: `<origin>/<handle>/mcp`, an MCP server over the files the person attached to that
agent, each reached at its own `/mcp` as them (2026-11-28, AUI-497). Three layers: a file's MCP server → the workspace
→ appOS. Code: `cloud/workspace.ts` (pure rules), `cloud/workspace-mcp.ts` (the server), the `Workspace` Durable
Object and AppEntry `#asWorkspace` in `cloud/worker.ts`.

- **Resource:** `<origin>/<handle>` (the workspace: its MCP server and `GET …/agent`) or `<origin>/<handle>/mcp` (the
  MCP server alone, as an MCP client names the URL it was given). Its metadata is at
  `/.well-known/oauth-protected-resource/<handle>[/mcp]`, as for any address. The consent page shows "your
  workspace", and only the handle's own person may allow an agent there: anyone else gets `invalid_target`, as for a
  file not shared with them. git can't (`invalid_target`). A file named "mcp" at the top of a Drive keeps every URL
  under it (`…/<handle>/mcp/mcp` is its MCP server), but its bare address as a resource is the workspace's.
- **Grants and tokens:** a workspace grant lives in the person's `Workspace` (one per person), under the same rules as
  a file's (`cloud/agents.ts`): codes once, refresh tokens rotating, a reused one revoking, at most 20 per person,
  RFC 7009. Its codes and refresh tokens name `workspace` and the person where a file's name the file. Access tokens
  are their own type, `appos-workspace+jwt` (`iss`, `sub`, `aud`, `client_id`, `via` `mcp` or `cli`, `gid`, `iat`,
  `exp`, `jti`), so a file token never passes as one, nor one as a file token.
- **At the address:** the edge takes a workspace token only at `/<handle>/mcp` and `/<handle>/agent`, spelled exactly
  so, when `aud` is that workspace (a token for `…/mcp` reaches `/mcp` alone), the handle is the token's person's now,
  and their `Workspace` still holds the grant for that client and that resource. Anything else is the address's
  `401 invalid_token`, so one person's token never reaches another's workspace. Browsers are refused as at any
  address, and bodies are capped at 1 MB. `GET <origin>/<handle>/agent` answers
  `{ "surface": "mcp", "mcp": "<origin>/<handle>/mcp" }`.
- **Attaching a file:** the person attaches a file they hold a role in to one of their workspace's agents (below). The
  file's runner links a grant there for that agent (`AgentGrant.workspace`: the workspace grant's id, `via` `mcp`,
  their role now, the workspace's resource), for a build that declares `appos.mcp` only. A linked grant has no code
  and no refresh token, so no token is ever issued for it: a file token naming it is refused, and only the
  workspace's forward for its own workspace grant may use it. The file's Share sheet lists it (`workspace: true`);
  revoking it there, the person losing their role, or the file going to Trash cuts the agent off that file at once.
- **Each call** goes to the file's own `/mcp` as the person (`Call.agent` with `workspace`), so the runner checks the
  linked grant and the person's role, caps the role and stamps `x-appos-via: mcp`, as for a file token, and lets it
  reach `/mcp` only. A file that refuses comes off the workspace. A call checks only the file it names, and the
  agent's cancel reaches the file's request.
- **Bounds:** the workspace reads at most 2 MB from one file for one request (`WORKSPACE_LIMITS.responseBytes`, every
  response together: a larger Content-Length is refused unread, a longer body or event stream is cut there, and what
  waits on that file fails at once). `tools/list` reads at most 8 MB from all files together (`listReadBytes`, kept or
  not), answers within 2 MB, and asks 6 files at a time. A file past it is left out of `tools/list`, and `describe` or
  a call says which file answered too much.
- **Ending it:** `DELETE /api/cloud/workspace/agents`, or RFC 7009 with one of its tokens, ends the workspace grant
  and every grant it linked. A linked grant whose workspace grant or attachment is gone (ending it on its file failed:
  the file didn't answer) is never usable, and the file's Share sheet ends it the next time it lists its agents, once
  its Workspace says it hangs on nothing (a link under a minute old is left: an attach links the file first).
- **The person's calls** (ShellEntry, with their session; a device-login CLI's at `/api/cloud/cli/workspace…`):

| | |
|---|---|
| `GET /api/cloud/workspace` | `{ address, mcp, agents: [{ id, client, name, kind, via, role, resource, at, used?, files: [{ app, id, kind, grant, role, name, slug, at }] }] }` |
| `POST /api/cloud/workspace/files { agent, app, id }` | Attaches a file. 404 for a file they have no role in, 409 `no-mcp` for one whose build serves no MCP (or never ran), 429 past 50. |
| `DELETE /api/cloud/workspace/files { agent, app, id }` | Detaches it; its linked grant ends. |
| `DELETE /api/cloud/workspace/agents { id }` | Ends the agent, its tokens and its files' linked grants. |

- **Not yet:** a page for attaching (the API is all there is), and merging same-kind files into one set of tools
  (docs/backend.md, "Workspace MCP").

## git

`appos git-credential` (scripts/appos.mjs) is git's credential helper for files' repositories:
`git clone <origin>/<handle>/<folders>/<name>.git` works for a member of a file nobody opened to the web, after a
one-time setup.

```sh
node scripts/appos.mjs git-setup                 # or: appos git-setup [<appOS origin>]
git clone https://appos.assistant-ui.workers.dev/simon/engine.git
```

- **Setup** writes a fresh `[credential "<origin>"]` section at the end of git's global config: `helper` set to `""`
  (so a keychain helper set before it, such as the system config's, never holds appOS's tokens), then
  `!'<node>' '<appos.mjs>' git-credential --origin '<origin>'`, and `useHttpPath true`, since a token is for one file.
  Running it again replaces the section and moves it last.
- **One appOS:** the helper is pinned to its `--origin` and answers git about nothing else. Asked about any other host,
  it fetches nothing, registers nowhere and opens no page, so a helper entry git runs for other hosts (a global
  `credential.helper`, a second setup) can't make it sign in anywhere else. Without `--origin`, with a path, or with
  plain http to another machine, it refuses to run.
- **Helpers after it:** git hands `store`, with the token, to every helper in its list for that URL, and a helper set
  after appOS's section is in the list: one set later in the global config (`git config --global credential.helper
  osxkeychain` adds a `[credential]` section after appOS's), or in a repository's own config. Setup lists the helpers
  git would run after appOS's and warns about each. Run it again to put appOS's section last in the global config;
  scope any other helper to its own hosts (`credential.<url>.helper`). The token it might keep lasts an hour and
  carries `password_expiry_utc`.
- **get:** the repository's resource is git's protocol, host and path, each segment encoded as the cloud encodes it.
  The helper answers from its cache, refreshes a token with less than 5 minutes left, or signs in: appOS's metadata
  (its issuer must be the origin git talks to, and every endpoint must be on it), PKCE S256, a loopback redirect on
  `127.0.0.1` at a free port, `resource` the repository, `appos_via: "git"`. It prints the consent page's URL and
  opens a browser unless there is none (`APPOS_NO_BROWSER`, SSH, Linux without a display). The redirect counts only
  with the sign-in's `state`, and only with `iss` this issuer (RFC 9207). It waits 5 minutes.
- **Over SSH** (no browser here), the browser that allows git is on another machine, and its redirect to
  `127.0.0.1` can't reach the helper. So the helper also reads the terminal (`/dev/tty`, since git holds stdin and
  stdout): the person pastes the address the browser ended on, and it counts as the redirect would, with the same
  checks. A forwarded port still works. Without a terminal, only the loopback does. git gets `username=appos`,
  the access token as `password`, and `password_expiry_utc`.
- **Client:** the helper is appOS's own client `appos-git` ("Clients" above), so the consent page shows it as
  appOS's own, and Deny tells git at once that the person declined.
- **Tokens** live in `~/.config/appos/git/` (0700), one file per resource (0600), written whole. Never printed, never
  in a URL, never in the repository's config.
- **One git at a time:** appOS takes a refresh token once, and a second use ends the grant, so each file's refresh
  and sign-in run under a lock, `<file>.lock`, made with an exclusive create and holding `<pid> <nonce>`.
  - A lock whose process is alive is never taken over for being slow. A helper holds one at most about 5:45 (the
    consent wait and three 15 s requests), and others wait 7 minutes. Only past an hour, when the pid can only be
    another process's, is a live pid's lock stale. A dead pid's lock is stale at once.
  - A stale lock is taken over atomically: renamed to a name of the helper's own, confirmed to be the very lock
    judged stale (pid and nonce), then a new one made with an exclusive create. A live lock moved by mistake is put
    back with a hard link, which never replaces a lock made since.
  - The holder checks that the lock still has its nonce right before it spends a refresh token or signs in, and
    removes it only if so.
  - A refresh appOS refuses (the grant ended) drops the file only if it still holds the refresh token just spent; if
    another git has newer tokens there, they stay and are used. Otherwise it signs in again.
- **erase** (git's answer to a 401 with the token it was given): a token that ran out goes and its refresh token
  stays. One appOS refused while it was good means the grant is gone, so both go and appOS is told (RFC 7009), and
  the Share sheet doesn't list an agent nobody holds. A password the helper didn't give leaves its tokens alone.
  Without a password (`git credential reject` by hand), everything for that repository goes. **store** keeps nothing.
- **Never:** a token for another origin, for plain http except to this machine, or for a URL with no repository path.
- **Submodules:** each submodule in appOS is its own file, so `git clone --recurse-submodules` (or `git submodule
  update`) asks the person to allow git once for each of them, one page after another.

The device-login CLI path (docs/backend.md, "CLI sign-in") is unchanged; it is not folded into these endpoints yet.
