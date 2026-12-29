# Add AI, voice and permissions

Give a person a useful app before asking them to turn anything on. In the [reading-time calculator](../06-developer-tools/02-local-development.md), counting words is local. Asking for a title can send the draft to a model. Make that a separate action and say what leaves the page.

## Suggest a title

For a test that uses no provider key, use [a simulated model on a website](../08-embedding/02-provide-ai.md#try-a-local-response). For a real call in Alto, [connect a provider](../03-ai-and-agents/03-ai-and-voice.md) and use sample text. Your provider can charge for it.

Declare `"ai"` in [`alto.apis`](01-manifest.md#declare-apis). For the reading-time calculator, create `public/manifest.webmanifest` with the following contents. If your app already has a manifest, add `"ai"` to its existing API list.

```json public/manifest.webmanifest
{
  "name": "Reading time",
  "version": "1.0.0",
  "start_url": "/",
  "alto": { "apis": ["ai"] }
}
```

Add this inside `<main>` in the calculator’s `index.html`.

```html index.html
<p>Requesting a title shares your draft with the AI service.</p>
<button id="suggest">Suggest a title</button>
<button id="cancel" hidden>Stop</button>
<p id="answer" role="status"></p>
```

Append the example to the calculator’s `main.js`, which already imports `alto` and defines `field`. Put the instruction in a system message and send the draft as the user message.

Give each click its own `AbortController`. Pass `stop.signal` to both `LanguageModel.create` and `session.promptStreaming` so **Stop** works while connecting and while the title streams. Only write to the answer area. The person can keep editing the draft.

<details class="doc-source">
<summary>Stream a title and handle Stop · main.js</summary>

```js main.js
const suggest = document.querySelector("#suggest");
const cancel = document.querySelector("#cancel");
const answer = document.querySelector("#answer");

suggest.onclick = async () => {
  const text = field.value.trim();
  if (!text) {
    answer.textContent = "Add a few words first.";
    return;
  }

  const stop = new AbortController();
  cancel.onclick = () => stop.abort();
  suggest.disabled = true;
  cancel.hidden = false;
  answer.setAttribute("aria-busy", "true");
  answer.textContent = "Thinking…";
  let session;
  try {
    session = await alto.LanguageModel.create({
      initialPrompts: [{
        role: "system",
        content: "Suggest a short title for the draft. Answer with just the title."
      }],
      maxOutputTokens: 100,
      signal: stop.signal,
    });
    const stream = session.promptStreaming(text, { signal: stop.signal });
    const reader = stream.getReader();
    let title = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      title += value;
      answer.textContent = title;
    }
    if (!title) answer.textContent = "No title returned.";
  } catch (error) {
    const reasons = {
      denied: "AI access is off for this app.",
      "not-configured": "Check your AI provider and app permissions.",
      "over-limit": "This suggestion would exceed the app’s AI limit.",
      interrupted: "The answer was cut short. Try again.",
      refused: "The model declined to suggest a title.",
      "rate-limited": "Too many requests. Try again later.",
    };
    answer.textContent = error.name === "AbortError"
      ? "Stopped."
      : reasons[error.code] ?? "No suggestion available. You can keep editing.";
  } finally {
    answer.removeAttribute("aria-busy");
    session?.destroy();
    suggest.disabled = false;
    cancel.hidden = true;
  }
};
```

</details>

Rebuild. Try the button with an empty draft, then with *Pack the blue mug for the cabin*. Refuse access once. You should still be able to calculate reading time and edit the draft. To see the same app stream a title and stop halfway through, [try it with a local service](../08-embedding/02-provide-ai.md#test-the-prompt).

## Choose how to use a model

- `await alto.LanguageModel.availability()` checks whether a session could be available. It doesn’t verify a working key, available funds or a successful request.
- `session.prompt(text)` returns a full string. `session.promptStreaming(text)` gives you a stream of text pieces. Append each to a text node. Treat output as untrusted input, especially if you render Markdown.
- A session keeps the conversation. Reuse one only for related turns. Use `session.clone()` to branch or `session.destroy()` to stop outstanding work and finish the session.
- `session.usage` reports tokens and estimated `costUsd`. To see each model call, [listen for `usage`](#/sdk-ai/usage-and-errors). A model name is a hint to the host. With [AI Gateway](../03-ai-and-agents/03-ai-and-voice.md#use-another-provider), the user may let another provider answer. Don’t promise where an attachment goes based on the model you requested.
- For tools, validate arguments in the code that executes each action. Ask for confirmation before sending, deleting or spending on someone’s behalf. A model requesting an action doesn’t establish consent.

Catch `CloudError` from `@alto-os/sdk` for service errors. A cancelled call can instead throw an `AbortError`. A user who declines a different provider can get `not-configured` even with AI permission. For `too-large`, send a shorter selection. For `provider` or `unavailable`, preserve the input and let the person retry. Never silently switch providers after someone declines.

## Dictate a line

Voice is separate from model access. In Alto, declare `"microphone"` in `alto.apis`. The shell handles the microphone and transcription service. Your app receives events. Start from a deliberate action and keep a visible Stop control while the session is active.

```js
import { alto } from "@alto-os/sdk";

export function dictate({ preview, commit, showError }) {
  const recording = alto.voice.transcribe({ language: "en" }, event => {
    if (event.event === "partial") preview(event.text);
    if (event.event === "final") {
      preview("");
      commit(event.text);
    }
    if (event.event === "error") showError(event.message);
  });
  return recording;
}
```

Supply functions for tentative text, confirmed text and an error message. Replace the previous partial transcript on every update. Only append a **final** segment once. Call `recording.stop()` from Stop, then wait for `recording.ended` before clearing the recording UI. Stop when leaving the screen too.

The `listening` event includes `provider` and `onDevice`. Use these if you tell someone where transcription happens. Always provide a way to type instead.

## Ask at the point of use

`await alto.permissions.query("ai")` can return `"prompt"`, `"granted"` or `"denied"`. `request` asks for a decision if needed. For AI, the first prompt can trigger the request itself. Avoid asking for every permission when the app starts.

Use the SDK name in `query` or `request`. For example, the manifest calls clipboard access `clipboard-read`, but the SDK call is `alto.permissions.request("clipboard")`.

| Declare in the manifest’s `alto` object | SDK name and use |
| --- | --- |
| `apis: ["ai"]` | `ai` for model calls |
| `apis: ["microphone"]` | `microphone` for transcription |
| `permissions: ["clipboard-read"]` | `clipboard` to read the clipboard |
| `permissions: ["local-network"]` | `local-network` to reach local devices |
| `connections` with the [scopes you need](09-connections.md) | `github` for GitHub or `atproto` for Atmosphere |

A browser permission can still be needed after Alto grants access. A new clipboard grant takes effect in a fresh frame. Save changes before `alto.restart()`, then let the person press Paste again. For editable fields, ordinary keyboard and system Paste often suffice.

A website using `@alto-os/shell` has its own [permissions and services](../08-embedding/01-embed-options.md). Test both allowed and declined paths there too.
