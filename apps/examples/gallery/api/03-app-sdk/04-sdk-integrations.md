# Connections, agents and roles

Choose the smallest integration that does the job. To read a GitHub profile, use a connection. To let an agent read a count from a file, [give that file a tool](#/mcp). Starting a separate session on someone’s host requires more setup and approval.

## Connections

Declare providers and scopes in `alto.connections` in the manifest. [Connect to a service](#/connections) has a GitHub example and the available scopes.

| Method | Return value |
| --- | --- |
| `await alto.connections.list()` | One `Connection` per available account or service, with `id`, `provider`, `label`, `scopes` and sometimes `url`. |
| `await alto.connections.add({ url, label?, liveWorker? })` | Ask the person to connect a custom server. Returns `{ id }` or rejects, for example with `denied`. |
| `await alto.connections.fetch(id, url, init?)` | A `Response` from an HTTPS URL on that connection’s server. Check the status even when the promise resolves. |
| `await alto.connections.remove(id)` | Remove a custom connection the caller added for this app. Returns `false` if it was absent. |

A `ConnectionInit` can supply `method`, `headers` and `body`. Use a string for text or an object for JSON. Alto Cloud accepts up to 1 MiB per request body after encoding (`bad-request` above that) and 8 MiB per response (`too-large`). Handle redirects yourself. Keep credentials out of the request. For Atmosphere use the server in the connection’s `url`.

**Check who will use a custom connection.** The `liveWorker` option can give a particular file’s backend access for its owner and editors. By default it uses the file open in this frame. Explain that before a person connects a server. See [Connect a team server](#/connections/connect-a-team-server) for address limits and access.

### GitHub

`await alto.github.fetch("/user")` uses GitHub’s API through the person’s connection. It takes the same optional `ConnectionInit`. On the first call Alto can offer sign-in and ask for access.

`await alto.github.permission(owner, repo)` returns a `GithubPermission` (`admin`, `maintain`, `write`, `triage` or `read`) or `null`. A repository that moved or isn’t visible to the caller can also return `null`. Check the app’s requested scopes separately.

## OAuth for one file

**Experimental.** Use `await worker.oauth(client)` for an account that a hosted file needs on its backend. Members can read the status. Only the owner in the app can set up a client, sign in or sign out. Check for `unsupported` on hosts without this feature. Enable `"sign-in"` in `alto.apis` and allow the necessary provider hosts in `alto.network`.

An `OAuthClient` supplies HTTPS `authorize`, `token` and optional `revoke` URLs, a `scopes` array and optional `params`. The host calls `revoke` only when it is on the same origin as `token`. The fields `clientId` and `clientSecret` name [server configuration values](#/backends/configure-server-secrets). Use names ending in `_CLIENT_ID` and `_CLIENT_SECRET`. The host uses the publisher’s configuration if it’s present. Otherwise it looks for a client this owner set up for the app on this host. Leave out `clientSecret` for a PKCE-only client. **Never put a secret value in the bundle.**

Share the same client definition between the page and worker. Here’s the shape for a service that supports PKCE. Use that provider’s actual endpoints and scopes.

```js
export const client = {
  authorize: "https://login.example.com/authorize",
  token: "https://login.example.com/token",
  revoke: "https://login.example.com/revoke",
  scopes: ["items.read"],
  clientId: "TRACKER_CLIENT_ID",
};
```

This example needs `login.example.com` in `alto.network`. Include the API hostname too if it’s different. For the redirect URL use the host’s address followed by `/dbcr/<app DID>/callback`. The host can also provide the exact address at setup.

### Several accounts

To keep more than one account of a provider in a file, give each client an `account`, a name of your own in small letters, digits and dashes: `{ ...client, account: "work" }`. Each name has a sign-in of its own, and so has a client without one. Pass the same client in the LiveWorker. Keep the list of names in your file’s storage.

A host from before this feature keeps one account. There `worker.oauth(client)` rejects with `unsupported`, but `token()` in the LiveWorker ignores the name and returns the token of the client without one. Use a name in the LiveWorker only once the page has found it `signed-in`. Keep who the account is, such as the address the service returns, and check it before you act with a token.

If someone picks the same account twice, both sign-ins can share one grant at the provider. Signing one of them out may then end the other. `forgetClient()` signs out every account using that client across the owner’s files of this app on this host. Only this file’s are ended at the provider: for the others, remove the app in the account there.

### Sign in on the page

Read `OAuthState` when the file opens and again after a redirect. Show actions only to the owner. In an owner’s view, put a hidden `<button id="sign-in" hidden>Sign in</button>` and a `<p id="message" role="status"></p>` on the page. Wire up the button for the signed-out state.

```js
const button = document.querySelector("#sign-in");
const message = document.querySelector("#message");
const auth = await worker.oauth(client);
button.hidden = auth.status !== "signed-out";
if (auth.status === "signed-out") {
  button.onclick = async () => {
    try {
      await auth.signIn();
    } catch (error) {
      if (error.code !== "declined") message.textContent = "Couldn’t start sign-in.";
    }
  };
}
```

| `status` | Next step |
| --- | --- |
| `needs-client` | If the owner is providing their own client, show `redirectUri` for registration. Call `setClient({ id })`, adding `secret` for a confidential client. |
| `signed-out` | Offer `signIn()` from a press. Check `error` for `denied`, `scope`, `refused` or `failed`. `refused` means that the provider doesn’t accept the app’s OAuth client, for a new sign-in or to renew the file’s. If signing in again doesn’t help, the client needs a repair. If the state has `signOut()`, offer it to remove the sign-in that couldn’t be renewed. Owner-provided clients may support `forgetClient()`. |
| `signed-in` | The backend can obtain the token through `env.alto.oauth(client).token()`. Offer `signOut()`. |

`setClient()`, `signOut()` and `forgetClient()` return the next state. Offer `signIn()` directly from the owner’s button. If they decline, it can reject with `declined`.

### Use the file’s account

In the LiveWorker, `await this.env.alto.oauth(client).token()` returns an access token or `undefined` when the file needs to sign in. The runtime refreshes it when possible. A temporary provider failure can throw. Never return the token to the page.

The account belongs to the file. A [scheduled job](07-liveworker-runtime.md#scheduled-work) can use it without a member present. For interactive calls, decide explicitly which operations other members may perform through this account. Check the caller and operation before using it. To act as each member instead, use a [provider connection](#/connections/from-a-liveworker).

## Agent sessions

**Limited access.** Use `alto.agents` from a file in Alto cloud, with `"agents"` in `alto.apis`. A session also needs a host that runs agents. [Try requesting a session](#/agent-integration/request-a-session).

| Method | Behavior |
| --- | --- |
| `await alto.agents.start(options?)` | Returns an `AgentSession` or `null` if the person cancels. **Lost reply?** Check `list()` and `startedHere` first. Retrying can start a second billable session. |
| `await alto.agents.attach(id?)` | Offer to open this file in an existing session. Can also return `null`. |
| `await alto.agents.canStart()` | Experimental: it may change or go without notice. Whether the person has a host that runs agents or may connect one. False means the start sheet has nothing to pick, so you can leave its button out. It never asks the person: `undefined` until they allowed your app agent sessions. |
| `await alto.agents.list()` | Live sessions with this file open, newest first. `try-again` means Alto can’t tell right now. |
| `alto.agents.watch(fn)` | Receive each session, then changes. An `ended` event can mean the file was detached. Returns an unsubscribe function. |
| `alto.agents.watchConversation(id, fn, onError)` | Highly experimental. Receive the whole conversation as an array of `unstable_AgentMessage`, again each time it grows. `onError` means this file can’t read it any more. Alto retries a lost connection itself. Returns an unsubscribe function. |
| `await alto.agents.send(id, text)` | Highly experimental. Write to the agent, for sessions with `writes`: up to 8,000 characters, 10 messages and stops a minute together. The agent is told that your app wrote it, not the person, so it never counts as their approval. Rejects with `unsupported` while the host’s program can’t tell the agent that. |
| `await alto.agents.interrupt(id)` | Highly experimental. Stop the current turn and keep the session open. Handle `try-again` while the agent starts or when the host can’t stop it just then, such as with a question open on its screen, `idle` when no turn runs and `unsupported` if the host doesn’t accept interrupts from apps for this agent. |
| `await alto.agents.show(id)` | Show the session to the person. Call from a press. |
| `await alto.agents.detach(id)` | Close this file and files opened with it there. The agent continues running. |
| `await alto.agents.end(id)` | End a session this app started from this file. Check `startedHere` and ask the person before ending work. |

All start options are optional. Keep `name` within 80 characters and `brief` within 4,000. Use `provider: "claude"` or `"codex"` where supported. `"antigravity"` appears in the type but currently returns `unsupported`. The person can change or clear a suggested `model` or `effort`. Access through the session is at most editor.

`start` has no idempotency key. An `AgentSession` has `id`, `name`, `host`, `provider`, `startedHere` and `state`. Handle `starting`, `working`, `idle`, `offline`, `ended` and `error`. An offline host can still be working. Check again before starting a replacement.

In `list()` and `watch()`, experimental `why: "asks"` means the agent needs the person on its host: for a yes to its start or to what it wants to do, a sign-in, or an answer there. Its state can be `error` meanwhile. Say so, and where (`host`). Once it has started, sending a message or stopping the turn then returns `try-again`, and the message says what it waits for.

The app and file that start a session can read its conversation and, if the host supports it, stop its turn. Those sessions have `conversation: true` in `list()`, also after a reload. It works for the person who started it, while the file is open in the session. No other app, file or person can. Interrupting needs the host online and this browser paired with it, or the one that started the session. So does sending.

Each message has `role` (`user` for the person, `app` for yours, or `assistant`), `text` and optional `tools` with a name, arguments, text output and failure flag when available. They can hold private data from the person’s other files and their host, so don’t store them in a file others can open.

Opening a file subscribes the session to the first five events marked `onOpen: true` in `unstable_useMcpEvent` from `@alto-os/sdk/statewire/mcp`. The agent can subscribe to other events with `events.subscribe`.

Use [LiveWorker lifecycle methods](07-liveworker-runtime.md#lifecycle-methods) to hear when a turn or session ends. [Receive a result through a tool](#/agent-results) and check which session sent it.

## Assistant drafts

The chosen assistant can make apps through `alto.drafts` when it declares `"drafts"`. These drafts stay in the current browser. [How the assistant role works](#/agent-integration/system-roles).

- `await create(name, files)` takes text by path, including `"/index.html"`. Keep the returned draft ID. There is no list call. The limits are 50 drafts per creating app here, 5 MB per file and 32 MB total per draft.
- `await read(id)` returns the latest files. Read before editing so you see the person’s changes.
- `await write(id, changes)` replaces the named files. A `null` value deletes that file. Changes affect the preview. The person updates their Home copy separately.
- `await open(id)` opens a draft from a press. `await logs(id, since?)` returns later log entries in sequence order with `seq`, `level` and `text`. Handle `not-running` when the preview is closed.

A deleted draft, one in another browser and one the assistant can’t access can all return `no-draft`.

## Installation and the store role

Declare `"install"` in `alto.apis`. `await alto.install(bundle)` hands a signed `ArrayBuffer` to Alto. Call directly from a press. Alto may ask for confirmation first. Handle `declined` if the person says no. A successful reply gives `{ name, did }`. Don’t use it to infer whether they already had the app.

Two more operations are for the chosen store. `await alto.install(did)` offers a published app from a press. Handle `declined` and `no-build`. `alto.onInstalled(dids, fn)` watches a list of up to 500 DIDs and returns an unsubscribe function. Outside that role you may get no callback.
