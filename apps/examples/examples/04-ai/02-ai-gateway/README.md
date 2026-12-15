# AI through your backend

The usual setup for a real site: the app asks `appos.LanguageModel`, the host page passes each call to its own backend with `aiGateway({ url })`, and the backend answers with `aiResponse()` from `@assistant-ui/appos-host/server`, using any AI SDK model and the site's own key.

- The app is unchanged from how it runs inside appOS: `appos.LanguageModel.create()`, then `session.promptStreaming()`.
- The key and the model choice stay on the server. A server without a key answers `aiErrorResponse(503, "unavailable", …)`, and the app gets that code and message.
- The endpoint is public: anyone can call it without the page. Rate-limit and budget it on the server too.

Run it with `ANTHROPIC_API_KEY` set to see real answers.
