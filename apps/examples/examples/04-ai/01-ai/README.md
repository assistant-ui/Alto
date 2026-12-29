# AI in an app

Wire an app to an AI service without a provider key. Replace the sample question and watch the site repeat your words. The [echo model](host/src/echo-model.ts) runs in the site’s page, so this example is free to try.

[The app](app/main.tsx) creates an `alto.LanguageModel` session, reads `promptStreaming()` and destroys the session when it finishes. The site supplies `services={{ ai: echoModel }}` and grants the app permission.

## Try it

1. Replace the text in **Prompt** with **Postcards** and press **Ask**. The reply should be **You said: “Postcards”**.
2. In `host/src/echo-model.ts`, change the greeting. Repeat the question. The app’s code stays the same.

Each click starts a new session. To see how a real service differs, [move the model to your backend](#/ai-gateway). To ask the visitor first, try the [built-in dialog](#/permission-dialog).
