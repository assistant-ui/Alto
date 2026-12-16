# AI, voice and permissions

appOS gives apps two capabilities beyond their sandbox: AI (language models) and voice (live transcription). An app asks for the capability, never for a provider. appOS picks the provider the user set up, holds the keys and the microphone, and asks the user once per app.

## Permissions

The first time an app uses a capability, appOS asks: "Riff wants to use AI", "Riff wants to use your microphone". The answer is kept per app DID, so updates keep it and the app can't change it. The user changes it in Settings or App info. Settings also lists an app that isn't on this device, such as one removed here, while a grant for it is kept: by the name its notifications were allowed under, else its DID, with Turn off and Reset but no Allow. The app asks again once it is back.

```js
import { appos } from "@assistant-ui/appos";

await appos.permissions.query("microphone");   // "granted" | "denied" | "prompt"
await appos.permissions.request("microphone"); // asks if never asked
```

- Capabilities: `ai`, `microphone`, `clipboard` ([Reading the clipboard](#reading-the-clipboard)), `local-network`, `github` and `atproto` ([GitHub](09-github.md) and the person's [Atmosphere account](11-atproto.md), two of an app's [connections](10-connections.md)). Camera and location come later the same way. Notifications are appOS's own question, never the app's ([Notifications](08-live-workers.md#notifications)).
- AI's prompt also sets the app's **spend limit**: $1, $5 or $20 a day, no limit, or a custom amount. It starts at $5/day. App info and Settings show what the app spent today and change the limit or turn AI off.
- A granted `microphone` also lets the app's frame call `getUserMedia` itself, from its next launch. `appos.voice` needs no such delegation.
- A public URL to one of the app's files (its webhook URL, git at its address, a URL it signs) is a permission too, asked of the file's owner for that file and closed in App info or Files: [Open a file to the web](04-cloud.md#open-a-file-to-the-web). Off by default.
- `appos.permissions` in the manifest lists browser features the app's frame needs. `"local-network"` delegates Chrome's Local Network Access (`allow="local-network-access"`), so the app can fetch and frame private addresses: a server on the LAN or a tailnet. appOS asks the person as an app that declares it opens, and delegates it only on a yes, when it makes the frame, since a frame's `allow` is fixed when it loads. The browser still asks on the first local request. `"clipboard-read"` lets the app read the clipboard, for Paste in its own menus (copying needs no declaration): [Reading the clipboard](#reading-the-clipboard). App info lists both. Embeds (@assistant-ui/appos-host) never delegate the local network: a site that calls `embedApp(iframe, …)` can put `local-network-access` in that iframe's own `allow`, which `<AppOSApp>` can't. They delegate the clipboard only after the app asks and the site grants it ([Reading the clipboard](#reading-the-clipboard)).

## Reading the clipboard

An app that declares `"clipboard-read"` in `appos.permissions` asks when it needs to read, never before: appOS shows no prompt as the app opens.

```js
if ((await appos.permissions.query("clipboard")) !== "granted" &&
    (await appos.permissions.request("clipboard")) === "granted") await appos.restart();
```

- appOS asks "Code wants to read your clipboard", once per app. Why appOS asks at all: the browser keys its own grant on appOS's origin, so after one yes there, any frame allowed to read would read silently.
- The frame gets `allow="clipboard-read"` only as it loads, so a grant counts from the app's next launch. `appos.restart()` brings that on: appOS starts the app again in a fresh frame, on the page it was on. The app saves what must survive first; nothing is handed across. After it, `query("clipboard")` is `"granted"` and `navigator.clipboard.readText()` works; the browser still asks before the first read.
- `appos.restart()` is for any app that needs a fresh start. Its promise never resolves; it rejects where nothing can restart the app. Outside appOS it reloads the page.
- `"denied"`: for an app that doesn't declare it, after a no (changed in App info or Settings), and in a page another app shows.
- Embeds (@assistant-ui/appos-host) answer both the same way: the site's `permissions.clipboard` or its `onPermissionRequest` decides when the app asks, and the restart loads the frame again.

## AI

`appos.LanguageModel` is the browser's Prompt API (Chrome's `LanguageModel`), served by the model the user set up in appOS instead of one in the browser. The names and what they do are the standard's:

```js
import { appos } from "@assistant-ui/appos";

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
- The conversation lives in the app's page. Each prompt sends it whole as one `ai` call. appOS caches each call's prompt (Anthropic's automatic prompt caching), so a later prompt reads the conversation before it from the cache.
- appOS's additions, which change none of the standard fields:
  - `model` on `create()`.
  - `maxOutputTokens` on `create()` and `prompt()`: the most one model call writes, thinking included. 4,096 unless set, up to the model's most.
  - `stopWhen(step)` on `prompt()`: runs after each step that called tools, with `{ index, text, calls: [{ name, input, output, error? }] }`. True ends the prompt there: it answers the text so far, and the conversation keeps the calls and their results. A prompt without it rejects once the model calls tools 32 times in a row without answering; with it, the loop runs until `stopWhen` or the model ends it.
  - `session.usage`: `inputTokens` (cached ones included), `cacheReadTokens`, `cacheWriteTokens`, `outputTokens`, `reasoningTokens` and `costUsd` so far.
  - A `usage` event after each model call (`e.usage`, with the `model` that answered and its `finishReason`, the AI SDK's: `"stop"`, `"length"`, `"content-filter"`, `"tool-calls"`, `"error"`, `"interrupted"` or `"other"`), and a `reasoning` event as the model thinks (`e.delta`). `"length"` means the answer was cut off at its output limit, which can be below `maxOutputTokens` near the spend limit (below).
- It never sets the page's global `LanguageModel`.

`appos.LanguageModel` is the one way an app calls a model.

- The `model` id on `create()` is a hint. The provider maps it, or uses its default.
- Calls go out from appOS, not the app's frame. The app never sees a key.
- Each model call's `usage` event carries what it cost: `e.usage.costUsd` at the list price of `e.usage.model`, the model that answered, as the spend limit counts it.
- Errors carry a `code`. `not-configured`: no AI key is set up; appOS itself then offers "Set up AI", which opens Settings, so the app needs no button for it. `denied`: the user turned AI off for this app. `over-limit`: the app spent its daily limit; appOS shows a notice with "Raise limit". `rate-limited`: a gateway refused the call for now. `refused`: the model refused to answer, after appOS's refusal fallback (Anthropic's, on every Claude model but Haiku) had its turn.

## Spend limits

- Each app has a daily limit, per UTC day, on every path: the app's page, and its server in the cloud (a Next.js route handler).
- A finished call costs its token usage (input, cache reads and writes, output) at the model's list price. appOS keeps one price table. A model it doesn't know costs as much as the dearest one.
- A call that ends before it finishes, because the app stopped it, the client went away or the provider cut it off, still counts: its prompt and what it streamed, estimated from their length. A call the provider refuses before answering costs nothing.
- A call starts only when what it may cost (its prompt and output limit) fits in what the app's limit has left today, after its spend and what its running calls may cost. A call that doesn't fit gets a lower output limit, down to 256 tokens; below that it fails with `over-limit`. A call cut off at that lower limit ends with `finishReason: "length"` on its `usage` event. A higher `maxOutputTokens` holds more of the limit while the call runs.
- Signed in, the account meters both paths together. Signed out, appOS meters the app's calls on that device.
- There are no call caps: every call runs on the user's own key, so the spend limit is the only daily limit. A call writes at most 4,096 output tokens unless it asks for more (`maxOutputTokens`), up to the model's most.
- An app embedded on another site (@assistant-ui/appos-host) gets the same limit, set by the host page (`spendLimit`, $5/day unless it says otherwise, `null` for none). The embed meters it per visitor in that browser. The visitor's appOS account isn't used: an embed has no appOS sign-in.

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

- **Roles → AI gateway**: an app the person picks to serve every app's AI calls with its own keys instead, such as AI Gateway, with Anthropic, OpenAI and Google keys ([Roles](12-roles.md)). appOS still asks for each app's `ai` permission. The key and spend limits above then serve only signed out.

Apps never see a key. Voice keys stay in appOS on that device. A local model plugs in as another provider.

## Files

- `appos.setTitle(title)` names the file the frame runs, as Home and the tab show it.
- `appos.openSettings()` opens appOS Settings.

## Links

- `appos.openExternal(url)` opens a web page as a new top-level page, with no opener and no referrer: a sign-in page, docs, anything outside the app. Call it from the tap or click itself.
- Why: a popup the app's sandboxed frame opens inherits the sandbox, and browsers won't show a page that sends Cross-Origin-Opener-Policy there. Sign-in pages do. Safari says "Navigation was blocked by Cross-Origin-Opener-Policy". The shell isn't sandboxed, so it opens the page.
- Only `https:` links, and `http:` on `localhost`, `127.0.0.1` or `[::1]`. Embeds (@assistant-ui/appos-host) answer it the same way.
