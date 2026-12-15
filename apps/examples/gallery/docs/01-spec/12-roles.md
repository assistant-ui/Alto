# Roles

Some jobs serve every other app, like answering their AI calls. appOS calls such a job a role, as Android does. One app holds each role for a person. When none does, appOS does the job itself.

The first role is `ai-gateway`.

## Who picks

- The person picks, in appOS Settings, under Roles, and nowhere else. No app can ask for a role, prompt for one, or change who holds it.
- appOS as shipped offers only the apps it lists for each role, by exact DID: for `ai-gateway`, AI Gateway (`did:web:appos.assistant-ui.workers.dev:apps:aigateway`). Not a host: Mint's apps get DIDs on appOS's host too. Developer mode, a switch in the same section, offers any app that declares the role. Turning it off gives each role such an app held back to appOS.
- Signed out, appOS does every job itself. The choice lives in the person's appOS account.

## Declare it

```json
{
  "name": "AI Gateway",
  "appos": {
    "did": "did:web:appos.assistant-ui.workers.dev:apps:aigateway",
    "home": true,
    "actors": { "Gateway": { "main": "backend.js" } },
    "roles": ["ai-gateway"]
  }
}
```

- `appos.roles` lists the roles the app can fill. Declaring one grants nothing: it only lets Settings offer the app.
- A role is served by the app's LiveWorker, in the person's home file (`appos.home`). The person opens the app once to make that file.
- Unknown role names are ignored.

## How a call reaches the holder

A call goes from the calling app to the host, and from the host to the holder's home file. It never goes through the shell.

- The host knows the calling app: it runs the app's server, so it knows which app made the call. The holder reads it from `env.appos.caller().serving`, `{ role, app }`, which only the host sets. `app` is the caller's DID, or its URL for an app opened from a URL.
- A call from an app's page goes through appOS's shell to the host, as every AI call from a page does. The shell names the page's app; proving a page's app to the host comes with appOS's origin proofs.
- `serving` is there only on the host's own call to the owner's home file. A request from the page, an agent or the open web never has it.

## ai-gateway

The holder serves every app's AI calls: `appos.LanguageModel` on a page, and the AI SDK in an app's server ([AI](07-ai-and-voice.md#ai)). Apps keep calling as they did; nothing changes for them.

- The host asks first whether the person allowed the calling app AI (the `ai` permission), as it always has. A refusal never reaches the holder.
- The holder gets `POST /appos/ai-gateway/v1/language-model`, in the AI SDK gateway's wire protocol: `ai-language-model-id` (`provider/model`, like `anthropic/claude-haiku-5-5`, or none), `ai-language-model-streaming` (`true` or `false`), and the call's options as JSON. It answers a stream of `data: <part>` lines, or the result as JSON, or `{ "error": { "message", "type", "code" } }`.
- The holder keeps its own keys and its own limits. appOS's spend limits are its own gateway's.
- With no holder, appOS's own gateway serves the call with the key in Settings, as before.
- Coming next: a `trustedAI` call, where the caller sets a destination rule, like "only Anthropic, with zero retention". The holder must keep to it or refuse. The `/v1/` path leaves room for it.

[AI Gateway](https://appos.assistant-ui.workers.dev/home?install=/apps/aigateway/aigateway.swbn) is appOS's own: the person's Anthropic, OpenAI and Google keys, each shown only by its last four, and which apps called it each day. A call that names a provider with no key goes to the first provider that has one.
