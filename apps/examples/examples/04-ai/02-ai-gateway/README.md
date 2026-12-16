# AI through your backend

The usual setup for a real site: the app asks `appos.LanguageModel`, the host page passes each call to its own backend with `aiGateway({ url })`, and the backend answers with `aiResponse()` from `@assistant-ui/appos-host/server`, using any AI SDK model and the site's own key.

- The app is unchanged from how it runs inside appOS: `appos.LanguageModel.create()`, then `session.promptStreaming()`.
- The key and the model choice stay on the server. A server without a key answers `aiErrorResponse(503, "unavailable", …)`, and the app gets that code and message.
- The endpoint is public: anyone can call it without the page. `host/api/ai.ts` refuses other sites' pages, caps each call at 4,096 output tokens, and has a stand-in rate limit to replace with a real one (per user, with a budget) before you ship.

Run it with `ANTHROPIC_API_KEY` set to see real answers.
