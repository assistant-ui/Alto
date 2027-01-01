# Connect an outside service

A shared project tracker might show each person their own issues, read a team server and sync a report overnight. **Choose whose account will make each request.**

| Task | Whose account | Works in a scheduled job? |
| --- | --- | --- |
| Show my GitHub issues | [Provider connection](#read-a-github-login) for the current member | No |
| Read a team server from this file | [Custom connection](#connect-a-team-server) from the person who added it, available through the worker to the owner and editors | No |
| Sync a report overnight | [File sign-in](#work-with-the-page-closed) managed by the owner | Yes, while signed in (experimental) |
| Call a service you pay for | [Publisher key](06-backends.md#configure-server-secrets) shared across the app’s files on that cloud | Yes |

With a provider or custom connection, Alto keeps the credential. Your app receives the response, which may contain private information.

## Read a GitHub login

Start with a bundled app using [the SDK](02-sdk.md). Merge this into the `alto` object in its manifest. Rebuild and open the new bundle in Alto.

```json
{
  "connections": {
    "github": { "scopes": ["read"] }
  }
}
```

Add a button and a place for the answer to `index.html`.

```html
<button id="account">Show my GitHub login</button>
<p id="result" role="status"></p>
```

In the page module, make the request only after the person presses the button.

```js
import { alto } from "@alto-os/sdk";

const button = document.querySelector("#account");
const result = document.querySelector("#result");

button.onclick = async () => {
  button.disabled = true;
  result.textContent = "Checking GitHub…";
  try {
    const response = await alto.github.fetch("/user");
    if (!response.ok) {
      result.textContent = "GitHub returned " + response.status + ".";
      return;
    }
    const { login } = await response.json();
    result.textContent = "Connected as @" + login;
  } catch (error) {
    const messages = {
      "not-connected": "Sign in to Alto and connect GitHub in Settings, then try again.",
      reconnect: "Reconnect GitHub in Settings, then try again.",
      denied: "Access to GitHub is off for this app.",
    };
    result.textContent = messages[error.code] ?? "Couldn’t check GitHub. Try again later.";
  } finally {
    button.disabled = false;
  }
};
```

1. With a test account, [connect GitHub](../03-ai-and-agents/02-app-permissions.md#connect-an-outside-service). Alto may offer to do this on the first call. Press the button again after connecting.
2. Decline the app’s request. The rest of the app should still work.
3. In **Settings → App permissions**, choose **Ask again**. Press the button and allow the app. You should see your GitHub login.

A successful call to `/user` doesn’t guarantee access to a particular repository. Check `await alto.github.permission(owner, repo)` for `"admin"`, `"maintain"`, `"write"`, `"triage"`, `"read"` or `null`. Handle a failed request even after checking. A private repository may also need the GitHub App installed.

## Choose the access you need

Put each provider you use under `alto.connections`.

| Field | Value | What it allows |
| --- | --- | --- |
| `github` | `{ "scopes": ["read"] }` | Reads on GitHub’s API, including GraphQL queries. |
| `github` | `{ "scopes": ["write"] }` | Changes as well as reads. Ask for this only if the app makes changes. |
| `atproto` | `{ "scopes": ["repo:app.bsky.feed.post"] }` | Create, update or delete this record type in the person’s own repo. |
| `atproto` | `{ "scopes": ["blob:image/*"] }` | Upload blobs of these types (`image/*`, `audio/mpeg`, `*/*`) with `com.atproto.repo.uploadBlob`. |
| `atproto` | `{ "scopes": ["rpc:app.bsky.feed.getTimeline?aud=did:web:api.bsky.app#bsky_appview"] }` | Call this one method at this service as the person, through their server. |
| `atproto` | `{ "scopes": ["include:app.beaconbits.authCore"] }` | Everything a [permission set](https://atproto.com/guides/permission-sets) holds. Add `?aud=<service>` for its methods. |
| `custom` | `true` | Ask the person to add a server, such as their own API. |

Atmosphere scopes use atproto’s [permission syntax](https://atproto.com/specs/permission), with these limits: no wildcard collections or methods, an `rpc:` scope names its service, and Alto ignores `transition:`, `account:` and `identity:` scopes. Prefer one permission set per namespace over a long list. Alto sends a set’s repo and rpc parts and leaves out the rest, such as private spaces, which it doesn’t support yet.

A provider connection and the app’s grant are separate. Increasing scopes can cause a new prompt. An Atmosphere account also approves each app’s scopes on its own server the first time an allowed app needs them. `await alto.connections.list()` shows the connections this app can use now. An empty list doesn’t tell you whether the person has an account elsewhere.

To ask for the account before any request, call `await alto.connections.connect("atproto")`. It runs the same prompts a first request would and returns `{ did, handle, url }`. Store the DID and show the handle, since handles can change.

## Make a request

`alto.github.fetch("/user")` is shorthand for `alto.connections.fetch("github", "https://api.github.com/user")`. The general form takes a connection ID, a full HTTPS URL on that connection’s server and optional `{ method, headers, body }`.

- The body can be text or an object to encode as JSON. Set the content type your API expects. Leave out credentials. Use this for text responses. Check `response.ok` and handle redirects yourself.
- For Atmosphere, use the server from the connection’s `url`, with paths under `/xrpc/`:
  - Records: POST to `com.atproto.repo.createRecord`, `putRecord` or `deleteRecord`. Specify the allowed `collection` and leave out `repo`. Show what will be published and to which account before sending.
  - Blobs: POST to `com.atproto.repo.uploadBlob` with a `Blob`, `ArrayBuffer` or typed array as the body. A `Blob`’s type is its content type. The response’s `blob` goes in your record.
  - Other services: GET or POST the method by its NSID, such as `/xrpc/app.bsky.feed.getTimeline?limit=30`. Alto sets `atproto-proxy` to the service your scope names. If your scopes allow the method at more than one service, set `atproto-proxy` yourself.
- For a custom server, stay under the folder of the connected URL. A connection to `https://api.example.com/team/mcp` can also reach `https://api.example.com/team/issues`, for example.

Keep the request body within **1 MiB** after encoding, or **20 MiB** for an Atmosphere blob. The response can contain up to **8 MiB** of text.

## From a LiveWorker

On a supporting host, `this.env.alto.connections` provides `list()` and `fetch()`. A provider request uses the current caller’s account. Make the first call on the page so Alto can ask for access. The worker can’t display a permission prompt.

For example, after the GitHub check above, this [LiveWorker method](#/liveworker-runtime/who-can-call-a-method) reads the login again from the backend. Call `await worker.call("myLogin")` on the page. Two people in the same file can get different answers.

```js
async myLogin() {
  if (!this.env.alto.caller()?.role) throw new Error("Members only");
  const response = await this.env.alto.github.fetch("/user");
  if (!response.ok) throw new Error("Couldn’t read your GitHub account");
  const { login } = await response.json();
  return login;
}
```

Return personal results directly to the caller. Writing the response to a shared list would show one person’s private issues to other members.

## Connect a team server

Declare `"custom": true` in `alto.connections`. Before offering **Connect**, show the address and explain who can use the connection. In a hosted file, the owner or an editor can connect a server for that file. Other editors can then use it through the worker.

```js
const { id } = await alto.connections.add({
  url: "https://api.example.com/team/mcp",
  label: "Team tracker",
});
```

Use your own server’s URL. Run this on the page when the person presses **Connect**. They sign in or supply a key in Alto’s dialog. The file defaults to the one open in the frame. You can specify its LiveWorker ID in `liveWorker`.

The worker can find the connection by ID in `await this.env.alto.connections.list()` and call `await this.env.alto.connections.fetch(id, url)`. A viewer can’t use the file’s connection. To reserve an operation for the owner, check the caller’s role **in the worker** before making a request to a fixed endpoint.

**If the person who added the connection leaves or loses edit access, the file loses that connection.** The file owner or the person who added it can also [remove it in Settings](../03-ai-and-agents/02-app-permissions.md#connect-an-outside-service). From the app, ask first, then use `await alto.connections.remove(id)` for a connection the current person added.

## Work with the page closed

[Scheduled work](#/liveworker-runtime/scheduled-work) has no live member request. Calling `this.env.alto.connections` in a schedule or webhook fails with `no-caller`, even when the scheduler reports the owner’s role.

For an overnight sync, use [OAuth for one file](#/sdk-integrations/oauth-for-one-file) on a supporting host. The owner signs the file in once from the page. Then `await this.env.alto.oauth(client).token()` can get an access token in `onSchedule` while the page is closed. Keep tokens in the backend.

If the service can’t renew access, keep the last successful report and its date. Pause the sync and ask the owner to sign in again next time they open the file. For a temporary service outage, use the [scheduler’s retries](#/liveworker-runtime/scheduled-work).

## When a request fails

| Code | Action |
| --- | --- |
| `not-declared` or `scope` | Check the built manifest, method and provider grant. |
| `ask` | Make the first request in the page where Alto can ask. |
| `not-connected` or `reconnect` | Offer a way to open Settings. Let the person retry after connecting. |
| `approve` | Alto is asking the person to approve the app on their Atmosphere account. Let them retry after. |
| `denied` | Keep the rest of the app available. Don’t ask in a loop. |
| `host` or `not-found` | Check the exact server and refresh the list of connections. The person may have removed one. |
| `no-caller` | Run the action in the signed-in person’s request. |
| `too-large` | Request fewer results per page or fewer fields. |
| `unavailable` | If the request could change something, check what happened before retrying. |
