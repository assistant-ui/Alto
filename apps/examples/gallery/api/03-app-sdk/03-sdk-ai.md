# Permissions, AI and voice

Declare the relevant API or permission in the [manifest](#/manifest). Ask when someone uses the feature. Keep the rest of the app usable after a refusal. For a working example with no provider key, [try a local response](#/provide-ai).

## Permissions

`await alto.permissions.query(cap)` reads the current choice. `await alto.permissions.request(cap)` can ask for a decision. Both return a `PermissionState` of `"granted"`, `"denied"` or `"prompt"`. A grant doesn’t create a provider account, add funds or override a browser setting.

| `Capability` | What else you need |
| --- | --- |
| `ai` | `"ai"` in `alto.apis` and a configured service |
| `microphone` | `"microphone"` in `alto.apis` and browser access to the microphone |
| `github`, `atproto` | A declared [connection](04-sdk-integrations.md) and provider sign-in |
| `clipboard` | `"clipboard-read"` in `alto.permissions` |
| `local-network` | `"local-network"` in `alto.permissions` and browser support |

Some grants change what a new frame can do. Save before `alto.restart()`. An embedded website controls its own [permissions and services](../04-shell-api/01-shell-api.md).

## LanguageModel

Use `alto.LanguageModel` or import `LanguageModel` from `@alto-os/sdk`. A session keeps its conversation. Start a separate one for each independent task. A paid provider can charge for every call, including calls made while a tool loop runs.

While an AI call is running, Alto asks before closing the app’s tab, even if the app has no [`alto.onRestart` listener](01-app-sdk.md#updates-and-restarts). Use that listener for work that continues between calls or after the last reply, such as saving the result.

```js
import { LanguageModel } from "@alto-os/sdk";

export async function title(text, signal) {
  const session = await LanguageModel.create({
    initialPrompts: [{ role: "system", content: "Suggest a short title. Reply with only the title." }],
    maxOutputTokens: 80,
    signal,
  });
  try {
    return await session.prompt(text, { signal });
  } finally {
    session.destroy();
  }
}
```

- `await LanguageModel.availability(options?)` checks expected input and output types and whether AI is denied. Of the `LanguageModelAvailability` values, this SDK currently returns `"available"` or `"unavailable"`. A prompt may still fail.
- `await LanguageModel.params()` returns `LanguageModelParams` with default and maximum `temperature` and `topK`, or `null`. A provider can impose tighter limits.
- `await LanguageModel.create(options?)` validates options and sets up a session. The first prompt can still ask for permission.

### Session options

`LanguageModelCreateOptions` includes these optional fields.

| Field | Meaning |
| --- | --- |
| `initialPrompts` | An array of `LanguageModelMessage` objects. Put any system message first here. |
| `expectedInputs`, `expectedOutputs` | Arrays of objects with `type`. Input accepts `text` and `image`. Output supports `text`. Use voice transcription for audio. |
| `tools` | An array of `LanguageModelTool` objects. See [tool calls](#tool-calls). |
| `model` | A hint. The shell selects the model. Name a Claude model with or without its provider, `claude-sonnet-5-6` or `anthropic/claude-sonnet-5-6`, and any other as `provider/model`, such as `openai/o3`. If you name none, Alto’s built-in AI uses Claude Haiku 5.5. It only has Claude: a call for another model fails with `not-configured` unless the user lets Claude answer instead. [AI Gateway](#/ai-and-voice/use-another-provider) can route a call to a different provider with the user’s permission. |
| `temperature`, `topK`, `thinkingEffort` | Sampling and reasoning hints. Effort can be `none`, `low`, `medium` or `high`. Support varies. |
| `maxOutputTokens` | A positive integer per call, including reasoning. The default is 4,096. The shell may reduce it. |
| `signal`, `monitor` | Cancel setup with an AbortSignal. A monitor can listen for `downloadprogress`. The current hosted model needs no local download. |

### Prompt and stream

A `LanguageModelInput` is a string or an array of messages with `role` and `content`. Use `user` or `assistant` for subsequent turns. Only the last assistant message can be a prefix. For images, declare `expectedInputs: [{ type: "image" }]`. In a user message, use content parts like `{ type: "image", value: blob }` and `{ type: "text", value: "Describe this." }`. Raw buffers are treated as PNG.

| Method on the session | Result |
| --- | --- |
| `await prompt(input, options?)` | One string |
| `promptStreaming(input, options?)` | A `ReadableStream<string>` of text pieces. Append each one. Handle errors while reading. |
| `await append(input, { signal }?)` | Add to history without asking for an answer. |
| `await clone({ signal }?)` | Branch from the same history and usage snapshot. |
| `await measureContextUsage(input, options?)` | Estimated tokens for the input and constraint. |
| `destroy()` | End the session and abort active and queued work. |

`LanguageModelPromptOptions` accepts `signal`, `thinkingEffort`, `maxOutputTokens`, `stopWhen` and `responseConstraint`. A constraint is a JSON schema. Parse and validate the returned text before using it. If you specify `omitResponseConstraintInput`, supply the constraint too.

### Tool calls

Give each tool a `name`, an optional `description`, an `inputSchema` with `type: "object"` and an `execute(args)` function. Validate the arguments and the caller there. Get the person’s confirmation for consequential actions.

The default loop stops after 32 steps if the model keeps calling tools. Supplying `stopWhen(step)` replaces that guard. Set your own bound. The callback sees the step’s `index`, `text` and `calls`. Return `true` to finish.

### Usage and errors

One prompt can make several model calls when it uses tools. For the **whole conversation**, read `session.usage`. To measure **each call**, attach a listener before you start the prompt. The session sends a `usage` event at the end of each model call.

```js
function watchUsage(session, show) {
  const onUsage = event => show(event.usage);
  session.addEventListener("usage", onUsage);
  return () => session.removeEventListener("usage", onUsage);
}
```

For example, `const stop = watchUsage(session, console.log)` prints one record per call. Call `stop()` to remove just this listener. `session.destroy()` ends the session.

- `session.usage` is a `LanguageModelUsage` snapshot. `inputTokens` includes cached input. The other counts are `outputTokens`, `cacheReadTokens`, `cacheWriteTokens` and `reasoningTokens`. `costUsd` is an estimate. Check actual costs with the provider.
- `event.usage` is a `LanguageModelCallUsage` with the same fields for that call, plus `finishReason` and, when known, `model`.
- `contextUsage` and `contextWindow` describe context in tokens. Treat these as estimates. Older names include `inputUsage`, `inputQuota` and `measureInputUsage`.
- Stopping a prompt with an `AbortController` causes `AbortError`. If a [site’s AI service](../04-shell-api/03-shell-services.md#stream-an-answer) ends the stream without a finish part, the SDK raises `CloudError` with code `interrupted`. The page may have shown partial text. Neither turn joins the session’s history. A tool that already ran can have side effects.
- A model refusal can raise `refused`. Also handle `denied`, `not-configured`, `over-limit`, `rate-limited` and unfamiliar codes. [See the error handler in the title app](#/ai-and-permissions/suggest-a-title).
- For a custom stream consumer, import `aiCall` from the SDK. `aiCall(options, model?, signal?)` returns a `ReadableStream` of `StreamPart` objects. These are lower-level AI SDK parts, including non-text events. Most apps can use `promptStreaming`.

## Voice transcription

`alto.voice.transcribe({ language?, keyterms? }, onEvent)` returns `{ stop, ended }` immediately. Call `stop()` to finish, then wait for `ended`. A failure arrives as a `VoiceEvent` before the terminal `end` event.

| `event` | Use |
| --- | --- |
| `listening` | Show the active `provider`, `onDevice` and any `downloading` status. |
| `level` | Update a meter from `level`. |
| `partial` | Show provisional `text` at `start`. Replace earlier guesses. |
| `final` | Commit `text` with `start`, `end` and optional `speaker`. Times are seconds since listening began. |
| `error` | Show a helpful message based on `code` and `message`. |
| `end` | Return the control to idle. |

[Add a dictation button](#/ai-and-permissions/dictate-a-line) and give the person an obvious way to stop it.
