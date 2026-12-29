# AI through your backend

Give your site control over the model and provider key. The site uses `aiGateway({ url: "/api/ai" })`. [The server route](host/api/ai.ts) picks a model and sends back an `aiResponse`. The app only calls `alto.LanguageModel`.

Start without a key. The missing-key response is a useful way to check the entire path without a paid request.

## Try it

1. Make sure `ANTHROPIC_API_KEY` is unset before starting the site. If you’ve already started it with a key, stop it, unset the variable and start it again.
2. Click **Ask**. Look for `unavailable: This site has no AI key set up.` Check for a POST to `/api/ai` with status `503` in the browser’s Network panel.
3. To try a paid response, keep the server local. Provide the key through the server process’s environment, check the model in `host/api/ai.ts` is available to your account and restart the site. Each request can cost money.

**Before deployment**, authenticate callers and enforce per-user budgets and request limits on your server. The example’s in-memory limit is shared by everyone and resets on restart. A browser origin check alone can’t protect a public endpoint. [How to provide AI](#/provide-ai).
