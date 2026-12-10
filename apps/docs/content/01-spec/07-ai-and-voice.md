# AI, voice and permissions

appOS gives apps two capabilities beyond their sandbox: AI (language models) and voice (live transcription). An app asks for the capability, never for a provider. appOS picks the provider the user set up, holds the keys and the microphone, and asks the user once per app.

## Permissions

The first time an app uses a capability, appOS asks: "Riff wants to use AI", "Riff wants to use your microphone". The answer is kept per app DID, so updates keep it and the app can't change it. The user changes it in Settings or App info.

```js
import { appos } from "appos-client";

await appos.permissions.query("microphone");   // "granted" | "denied" | "prompt"
await appos.permissions.request("microphone"); // asks if never asked
```

- Capabilities: `ai`, `microphone`, `github` ([GitHub](09-github.md)). Camera, location and notifications come later the same way.
- AI's prompt also sets the app's **spend limit**: $1, $5 or $20 a day, no limit, or a custom amount. It starts at $5/day. App info and Settings show what the app spent today and change the limit or turn AI off.
- A granted `microphone` also lets the app's frame call `getUserMedia` itself, from its next launch. `appos.voice` needs no such delegation.
- A public URL to one of the app's files (its webhook URL, git at its address, a URL it signs) is a permission too, asked of the file's owner for that file and closed in App info or Files: [Open a file to the web](04-cloud.md#open-a-file-to-the-web). Off by default.
- `appos.permissions` in the manifest lists browser features the app's frame needs. `"local-network"` delegates Chrome's Local Network Access (`allow="local-network-access"`), so the app can fetch and frame private addresses: a server on the LAN or a tailnet. appOS delegates it only to apps that declare it, and only when it makes the frame, since a frame's `allow` is fixed when it loads. The browser still asks the user on the first local request. `"clipboard-read"` delegates reading the clipboard (`allow="clipboard-read"`), for Paste in the app's own menus; copying needs no declaration. appOS asks first, once per app as it opens, like the microphone, and delegates it from the app's next launch once allowed: the browser keys its own grant on appOS's origin, so after one yes any frame allowed to read would read silently. The browser still asks before the first read. App info lists both. Embeds (appos-host) delegate what the app declares, the clipboard included, since the site picked the app.

## AI

`appos.LanguageModel` is the browser's Prompt API (Chrome's `LanguageModel`), served by the model the user set up in appOS instead of one in the browser. The names and what they do are the standard's:

```js
import { appos } from "appos-client";

if ((await appos.LanguageModel.availability()) === "available") {
  const session = await appos.LanguageModel.create({
    initialPrompts: [{ role: "system", content: "Answer in one line." }],
    model: "claude-haiku-5-5", // appOS's: a hint
  });
  for await (const text of session.promptStreaming("What is appOS?")) show(text);
  const rating = JSON.parse(await session.prompt("Rate it 1 to 5.", { responseConstraint: { type: "object", properties: { rating: { type: "number" } } } }));
}
```

- `availability()`: `available` inside a shell that hasn't turned AI off for the app, else `unavailable`. `params()` gives the provider's sampling limits.
- `create({ initialPrompts, expectedInputs, expectedOutputs, tools, thinkingEffort, temperature, topK, signal, monitor })`. Inputs are text and images (`expectedInputs: [{ type: "image" }]`, as a Blob or bytes); outputs text.
- A session: `prompt()` answers the whole text, `promptStreaming()` a ReadableStream of each next piece; `append()`, `clone()`, `destroy()`, `measureContextUsage()`, `contextUsage` and `contextWindow` (and the older `measureInputUsage()`, `inputUsage`, `inputQuota`). Prompts run one at a time. `responseConstraint` (a JSON schema) makes the answer JSON text. A `signal` aborts a prompt with an `AbortError`, and a prompt that doesn't finish adds nothing to the conversation.
- `tools: [{ name, description, inputSchema, execute }]`: the session runs the loop itself. Each call the model makes runs `execute(args)`, its result (or its error) goes back to the model, until the model answers.
- The conversation lives in the app's page. Each prompt sends it whole as one `ai` call.
- appOS's additions, which change none of the standard fields: `model` on `create()`; `session.usage` (`inputTokens`, `outputTokens`, `reasoningTokens`, `costUsd` so far); a `usage` event after each model call (`e.usage`, with the `model` that answered) and a `reasoning` event as the model thinks (`e.delta`).
- It never sets the page's global `LanguageModel`.

`apposModel(id)`, from `appos-client/ai-sdk`, is a language model in the AI SDK's shape (LanguageModelV4), so `streamText` and tools work as usual:

```js
import { streamText } from "ai";
import { apposModel } from "appos-client/ai-sdk";

const result = streamText({
  model: apposModel("claude-haiku-5-5"),
  system: "Answer in one line.",
  prompt: "What is appOS?",
});
for await (const text of result.textStream) show(text);
```

- The id is a hint. The provider maps it, or uses its default.
- Calls go out from appOS, not the app's frame. The app never sees a key.
- Each call's `finish` part carries what it cost: `providerMetadata.appos` = `{ model, costUsd }`, the model that answered and its list price, as the spend limit counts it.
- Errors carry a `code`. `not-configured`: no AI key is set up; appOS itself then offers "Set up AI", which opens Settings, so the app needs no button for it. `denied`: the user turned AI off for this app. `over-limit`: the app spent its daily limit; appOS shows a notice with "Raise limit". `rate-limited`: a gateway refused the call for now.

## Spend limits

- Each app has a daily limit, per UTC day, on every path: the app's page, and its server in the cloud (a Next.js route handler).
- Spend is measured, not estimated: each call's token usage (input, cache reads and writes, output) times the model's list price. appOS keeps one price table. A model it doesn't know costs as much as the dearest one.
- A call starts only while the app is under its limit, so the last call can go over by what one call costs.
- Signed in, the account meters both paths together. Signed out, appOS meters the app's calls on that device.
- There are no call caps: every call runs on the user's own key, so the spend limit is the only daily limit. In the cloud, a call returns at most 4,096 output tokens.
- An app embedded on another site (appos-host) gets the same limit, set by the host page (`spendLimit`, $5/day unless it says otherwise, `null` for none). The embed meters it per visitor in that browser. The visitor's appOS account isn't used: an embed has no appOS sign-in.
- `appos-client/ai-sdk` is its own subpath so the core SDK needs no AI SDK. `@ai-sdk/provider` is an optional peer, for types.

## Voice

```js
const session = appos.voice.transcribe({ language: "en-US", keyterms: ["Riff"] }, (e) => {
  if (e.event === "partial") showPartial(e.text);
  if (e.event === "final") addLine(e.text, e.start, e.end);
  if (e.event === "error") showError(e.message, e.code);
});
session.stop();
```

- Events: `listening` (`provider`, `onDevice`), `level` (0 to 1, ten times a second), `partial`, `final` (`start`, `end` in seconds since listening began, `speaker` when known), `error`, then `end`.
- appOS holds the microphone, so the app gets text, never audio.
- `keyterms` help providers that take them (ElevenLabs). On-device recognition ignores them.

## Providers

Settings → AI & voice:

- **AI**: the user's Anthropic key. Signed in, it is kept in their appOS account, encrypted, and serves every AI call: in appOS on any device, and the app's server in the cloud. There is no shared key; without one, calls fail with "Add your AI key in appOS Settings." Signed out, it stays on that device.
- **Voice**: "On this device" (the browser's speech recognition; on-device once the browser has the language pack, its online service until then; not in appOS Desktop yet), or ElevenLabs with the user's key.

Apps never see a key. Voice keys stay in appOS on that device. A local model or an app that serves a capability plug in as more providers.

## Files

- `appos.setTitle(title)` names the file the frame runs, as Home and the tab show it.
- `appos.openSettings()` opens appOS Settings.

## Links

- `appos.openExternal(url)` opens a web page as a new top-level page, with no opener and no referrer: a sign-in page, docs, anything outside the app. Call it from the tap or click itself.
- Why: a popup the app's sandboxed frame opens inherits the sandbox, and browsers won't show a page that sends Cross-Origin-Opener-Policy there. Sign-in pages do. Safari says "Navigation was blocked by Cross-Origin-Opener-Policy". The shell isn't sandboxed, so it opens the page.
- Only `https:` links, and `http:` on localhost. Embeds (appos-host) answer it the same way.
