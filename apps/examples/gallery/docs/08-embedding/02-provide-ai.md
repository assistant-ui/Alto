# Provide AI to an embedded app

The [reading-time app](../07-app-development/05-ai-and-permissions.md#suggest-a-title) asks for a title. Your site decides whether to allow the request and how to answer it. Start with a local service that streams the first four words of the draft. You can test consent, cancellation and spending limits without a model or a key.

Choose **Download project** to get the app and the site together. With Node.js 22.18 or later and npm, run `npm install` and `npm run dev` in the unzipped folder, then [test the prompt](#test-the-prompt). The app code is in `app/` and your page is at the top level.

## Try a local response

If you’re building by hand, start with [Run your app locally](../06-developer-tools/02-local-development.md) and [Embed an app](../03-embed-an-app.md).

1. Add [Suggest a title](../07-app-development/05-ai-and-permissions.md#suggest-a-title) to the calculator. Run `npm run build` in that project.
2. Copy `dist/app.wbn` to `my-site/public/reader.wbn`. Leave `hello.wbn` alone so the unsigned apps keep separate identities.
3. Replace the **site’s** `main.jsx` with the code below. Run `npx vite` in `my-site`.

`permissions` controls whether the service runs. After approval, `sampleTitle` reads the latest user message and yields one word at a time. The short delay gives you time to press **Stop**.

Each `text-delta` adds to the title. On success, send both `text-end` to close the text and `finish` to complete the call. Without `finish` the app reports an interrupted response, even if all four words arrived.

<details class="doc-source">
<summary>Stream the first four words · main.jsx</summary>

```jsx main.jsx
import { createRoot } from "react-dom/client";
import { AiError } from "@alto-os/shell";
import { AltoApp } from "@alto-os/shell/react";

function pause(signal) {
  return new Promise(resolve => {
    const timer = setTimeout(done, 400);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done);
    if (signal.aborted) done();
  });
}

async function* sampleTitle({ options, signal }) {
  if (signal.aborted) return;
  const user = options.prompt.findLast(message => message.role === "user");
  const parts = Array.isArray(user?.content) ? user.content : [];
  const text = parts
    .filter(part => part.type === "text")
    .map(part => part.text)
    .join(" ");
  if (!text.trim()) throw new AiError("bad-request", "Expected a draft.");
  const words = text.trim().split(/\s+/).slice(0, 4);

  yield { type: "stream-start", warnings: [] };
  yield { type: "response-metadata", modelId: "sample" };
  yield { type: "text-start", id: "title" };
  for (const [i, word] of words.entries()) {
    if (i) await pause(signal);
    if (signal.aborted) return;
    yield { type: "text-delta", id: "title", delta: i ? " " + word : word };
  }
  yield { type: "text-end", id: "title" };
  yield {
    type: "finish",
    finishReason: { unified: "stop" },
    usage: { inputTokens: { total: 0 }, outputTokens: { total: 0 } },
  };
}

createRoot(document.getElementById("root")).render(
  <main>
    <p>Local demo. The first four words of your draft become the title.</p>
    <AltoApp
      title="Reading time"
      src="/reader.wbn"
      style={{ width: "100%", height: 480, border: 0 }}
      services={{ ai: sampleTitle }}
      permissions={{ ai: "prompt" }}
    />
  </main>
);
```

</details>

## Test the prompt

1. Open the local URL. Paste *Pack the blue mug for the cabin*. Choose **Suggest a title**, then decline. You can still edit the draft and count words.
2. Reload the page, paste the same draft and allow the request. Watch the title grow to **Pack the blue mug**. Try a different opening sentence.
3. Ask again and press **Stop** after the first word. Expect **Stopped.** The draft stays intact. The app cancels the call and the service’s `signal` ends the wait.
4. Add `spendLimit={0}` to `<AltoApp>`. Save, reload and allow a request. The app should explain the limit before the service returns a word. Remove this setting when you’re done.

This service only handles the calculator’s text requests and reports zero token usage. For the [request and stream formats](#/shell-services/aiservice), see the reference.

## Send calls through your server

When you’re ready for live answers, replace the sample service with `aiGateway` from `@alto-os/shell`. This helper calls **your** backend. It doesn’t use the visitor’s AI Gateway app in Alto.

```jsx
import { aiGateway } from "@alto-os/shell";

const service = aiGateway({ url: "/api/ai" });
```

Pass `services={{ ai: service }}`, `permissions={{ ai: "prompt" }}` and a `spendLimit` to `<AltoApp>`. The helper posts JSON containing `options` and an optional `model`. It sends same-origin credentials by default. You can supply headers, for example for your site’s CSRF token.

On the server, use `aiResponse` from `@alto-os/shell/server`. The function below is the part of a POST handler that runs **after** your site has authenticated the request, checked its origin, limited its size and checked the caller’s allowance. Supply your configured AI SDK streaming model on the server.

```js
import { aiErrorResponse, aiResponse } from "@alto-os/shell/server";

export async function reply(request, model) {
  if (!model) {
    return aiErrorResponse(503, "unavailable", "No model configured.");
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return aiErrorResponse(400, "bad-request", "Expected a JSON request.");
  }
  return aiResponse(body, {
    model: () => model,
    signal: request.signal,
  });
}
```

Return that response directly so the browser can read the stream. The server chooses the model. Keep provider keys on the server, and enforce output, request rate and total spending limits there. Don’t log full prompts or provider responses by default. The [gateway example](#/ai-gateway) includes a route and a client.

## Test your limits

The page’s [spending limit](#/shell-services/spending) defaults to **$5 per app per UTC day** for this visitor on this site. It reserves an estimate before starting. A small budget can block even the first call. The provider’s bill can differ. Requests can also reach your endpoint directly.

- Before using a paid model, return `aiErrorResponse(429, "rate-limited", "Try again later.")` from your server. The app should report the problem and keep the draft.
- With a small server-side budget, try one short call. Press **Stop** during a second call and check the provider’s usage report. Cancellation can still cost money.

See [AI errors](#/ai-errors), [permission prompts](#/permissions) and [spend limits](#/spend-limit) for runnable examples.
