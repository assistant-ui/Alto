# GitHub

appOS gives apps the user's GitHub as a service, the way it gives them AI. The user connects GitHub once, in appOS Settings. An app declares that it uses GitHub and asks the user once. appOS holds the token and makes each call for the app, so no app ever sees it.

GitHub is the first provider of [Connections](10-connections.md): everything here is the `"github"` connection, and `appos.github.fetch(path)` is `appos.connections.fetch("github", "https://api.github.com" + path)`.

## Declare it

```json
{
  "name": "PR Summaries",
  "appos": {
    "did": "did:key:z6Mk…",
    "connections": { "github": { "scopes": ["read"] } }
  }
}
```

`"github": { "scopes": ["read"] }` directly under `appos` is the older spelling of the same thing, and still works.

- `scopes`: `"read"` (GET, HEAD and GraphQL queries) and `"write"` (every other call). `"write"` includes `"read"`. Unknown scopes are ignored.
- An app that doesn't declare it gets nothing: its calls fail with `not-declared`, and its permission request answers `denied`.
- The scopes are a ceiling. GitHub still decides each call by what the user may do, and by what appOS's GitHub App may do (read-only today, so a write fails at GitHub even when appOS allows it).

## Permission

The first call asks: "PR Summaries wants to use your GitHub". The prompt says when the app may also change things (`"write"`). The answer is kept per app DID, in the user's appOS account, so every device and the app's LiveWorkers follow it. The user changes it in Settings or App info.

```js
await appos.permissions.request("github"); // "granted" | "denied"
```

## From the app's page

```js
import { appos } from "@assistant-ui/appos";

const res = await appos.github.fetch("/repos/assistant-ui/assistant-ui/pulls/1");
const pr = await res.json();

const level = await appos.github.permission("assistant-ui", "assistant-ui");
// "admin" | "maintain" | "write" | "triage" | "read" | null
```

- `fetch(path, { method, headers, body })` takes a path on `api.github.com` (or GitHub's own full URL, as Link headers give it) and answers a `Response`: GitHub's status, its body, and `content-type`, `etag`, `last-modified`, `link`, `location`, `retry-after` and the rate-limit headers.
- The app's `accept`, `content-type`, `if-none-match`, `if-modified-since` and `x-github-api-version` go out. appOS sets `authorization` and `user-agent` itself; an app's own are dropped.
- `permission(owner, repo)` is the user's access to that repository, or `null` when GitHub shows them none (private and not theirs to see, missing, moved).
- Redirects come back as they are. Bodies are text, up to 8 MB.

## From a LiveWorker

```js
export class Host extends DurableObject {
  async fetch(request) {
    const level = await this.env.appos.github.permission("acme", "web");
    if (!["write", "maintain", "admin"].includes(level)) return new Response("Not yours.", { status: 403 });
    // …
  }
}
```

- `env.appos.github` has the same `fetch` and `permission` (and `env.appos.connections.fetch("github", url)` is the same call), as the person the current request or RPC comes from ([Claims](08-live-workers.md#claims)), with their token and their decision for this app.
- Only while that request runs. With no one calling (`onSchedule`, a webhook, the open web, a URL the LiveWorker signed) it fails with `no-caller`: a LiveWorker never acts on GitHub as its owner on its own. It fails the same way in `webSocketMessage` and `webSocketClose`, even though a person opened the socket.
- A CLI's or an agent's request is its person's: their GitHub, their decision.
- `env.appos.github` is undefined on a host without the service.

## Errors

Calls that appOS won't make throw with a `code`:

- `not-connected`: the user hasn't connected GitHub, or isn't signed in to appOS. On the page, appOS itself offers "Connect GitHub", which opens Settings.
- `ask`: the user hasn't answered for this app yet (a LiveWorker can't ask; the app's page asks with `appos.permissions.request("github")`).
- `denied`: the user turned GitHub off for this app.
- `scope`: a write the app doesn't declare, or the user allowed only reads.
- `not-declared`, `no-caller`, `reconnect` (GitHub no longer accepts the sign-in: connect again), `bad-request`.

GitHub's own refusals (401 aside, 403, 404, 422) come back as its answer, not as errors.

## What never goes through

- The endpoints that manage tokens and the App (`/applications`, `/authorizations`, `/app`, `/installation`), and the user's email addresses (`/user/emails`). No email reaches an app through appOS.
- Hosts other than `api.github.com`, paths with dot segments or encoded slashes, request bodies over 1 MB.

## Connecting

Settings → Connections → GitHub:

- **Connect GitHub** signs the user in to appOS's GitHub App on github.com. GitHub sends them back to Settings. Signed in to appOS only: the token is kept in their appOS account, encrypted, and used only in the cloud.
- It shows who it is connected as. **Disconnect** ends appOS's authorization at GitHub and forgets the token.
- appOS's GitHub App reads metadata, contents, pull requests and issues, and nothing else. Its tokens expire after 8 hours and appOS renews them.
- To reach private repositories of an organization, the App must be installed there (Settings links to it). Without it the user's public repositories and everything public still work.

## Not yet

- Writes: appOS's GitHub App is read-only. An app that declares `"write"` is asked as such, and its writes go to GitHub, which refuses them until the App's permissions grow.
- GitHub on hosts other than the cloud, and in embeds (@assistant-ui/appos-host).
- Several GitHub accounts per user.
