# AI in an app

The app opens a session with `appos.LanguageModel.create()`, the browser's Prompt API shape, and reads the answer as it streams from `session.promptStreaming(prompt)`. It never names a provider or holds a key: the shell running it serves the call. Inside appOS that is the person's own AI settings; embedded, it is the host page.

- The host serves the `ai` capability with `services={{ ai }}`. An `AiService` is a function from one call to a stream of AI SDK stream parts, so it can be a backend (next example), a model in the page, or a fake. This one is [a stand-in model](host/src/echo-model.ts) that echoes the prompt, so the example runs without a key.
- `permissions={{ ai: "granted" }}` lets the app use it without asking the visitor.
- A failed call rejects with a stable `code` the app can act on.
