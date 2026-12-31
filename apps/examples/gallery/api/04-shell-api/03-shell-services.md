# Shell services

A website decides which app requests to allow. Its server decides which calls it will pay for. Use the [local example](#/provide-ai) to try both sides of a permission prompt without a provider account.

Use [`aiGateway`](#aigateway) in the page and [`aiResponse`](#airesponse) on the server for model calls. Use [`readErrorReports`](#error-reports) on the server to check diagnostic batches.

## AiService

`services.ai` accepts an `AiService` from `@alto-os/shell`. The service receives a single `AiRequest`. Return an async iterable or a `ReadableStream` of `AiStreamPart` values.

| Request field | What to do with it |
| --- | --- |
| `options` | AI SDK model call options, including the prompt. Avoid storing or logging them. |
| `model?` | A model hint from the app. Your site selects the actual model. |
| `signal` | Watch this `AbortSignal` and pass it to any downstream request. |

### Read the prompt

`options` is a `Record<string, unknown>` with filtered AI SDK `LanguageModelV4` options. Here’s the `prompt` array for a system instruction and one user message.

```json
[
  { "role": "system", "content": "Suggest a short title." },
  { "role": "user", "content": [{ "type": "text", "text": "Pack the blue mug" }] }
]
```

- The [app](../03-app-sdk/03-sdk-ai.md#prompt-and-stream) supplies a string or text parts with `value`. In the service, user text parts have `text`. A message can have more than one part.
- A second turn can include earlier user and assistant messages. A tool result can also follow the user’s last message. Handle the full history if you support conversations or tools.
- Check what your service supports. Honor `maxOutputTokens`, which the site may lower. For a text-only service, reject unsupported inputs such as tool requests or images with `new AiError("bad-request", "Text only.")`. Never let a model hint choose an arbitrary server address.

### Stream an answer

For a typical text answer, yield `stream-start`, `response-metadata` with the actual `modelId`, then `text-start`, one or more `text-delta` parts and `text-end`. Use the same text `id` throughout. Each `delta` adds text, including any spaces. End with `finish`, a finish reason and usage. [See the complete stream](#/provide-ai/try-a-local-response).

- **The person presses Stop.** End the producer when `signal` aborts. Pass it to your service’s fetches and clear pending timers. The app sees `AbortError`. Work already done can still cost money.
- **Generation fails.** Throw an `AiError` with a code and a message safe to show the app. An error part can also carry the failure. Raw parts are dropped.
- **The service ends without a finish part.** The app’s `LanguageModel` reports `interrupted` even if it has shown some words already. Don’t treat the partial answer as complete.

## aiGateway

`aiGateway(options)` returns an `AiService`. `AiGatewayOptions` takes `url` (string), optional `headers` (string values) and optional `credentials` (defaults to `"same-origin"`). Only use headers that can be public to the visitor. Keep provider secrets on the server.

```js
import { aiGateway } from "@alto-os/shell";

export const live = {
  permissions: { ai: "prompt" },
  services: { ai: aiGateway({ url: "/api/ai" }) },
  spendLimit: 0.25,
};
```

Pass these settings to [`embedApp` or `AltoApp`](01-shell-api.md). The gateway sends a JSON POST with `{ options, model? }` to the site. It reads newline-delimited JSON. Each line carries `{ part }`, `{ done: true }` or `{ error }`. An early close without a final line is an error.

## aiResponse

Import `aiResponse` and `aiErrorResponse` from `@alto-os/shell/server`. They return standard Web responses. [See a POST handler](#/provide-ai/send-calls-through-your-server).

Use `await aiResponse(body, options)` after authenticating the request, bounding its size and checking the caller’s allowance. Pass the **parsed** JSON body. `AiResponseOptions` accepts these fields.

| Field | Use |
| --- | --- |
| `model(hint)` | Required. Return a `StreamingModel` or a promise of one. It must support `doStream` returning a readable stream of model parts. Choose from models you allow. |
| `signal` | Pass the incoming request’s signal so a disconnect can stop generation. |
| `headers` | Extra response headers, for example your rate limit information |

The helper checks for a prompt array and filters call options. It can return 400 (`bad-request`) or 413 (`too-large`) before contacting a model. The size check uses the length of the serialized options. Set your own request byte limit before parsing.

Return the streaming response directly. A 200 response starts the stream. Generation can still fail later. Disable response buffering in any proxy that delays partial results.

For a refusal before streaming, return `aiErrorResponse(status, code, message, headers?)`. For example, a site limit can return `aiErrorResponse(429, "rate-limited", "Try again in a minute.")`. The helper writes JSON with `{ error: { code, message } }` and disables caching.

An `AiError` carries the `code` and `message` of `AiErrorData`. Known `AiErrorCode` values are `not-configured`, `denied`, `unavailable`, `bad-request`, `too-large`, `rate-limited`, `over-limit` and `provider`. Handle unfamiliar codes too. See [AI error handling](#/ai-errors).

## Spending

`SpendLimit` is the page’s per-app estimate in US dollars per UTC day. Omit `spendLimit` for $5, set `0` to stop spending, a number from `0.01` to `10000` for a limit rounded to cents, or `null` to disable this estimate as a limit. An invalid value can throw `RangeError` on mount or update.

The page reserves an estimate before starting a call. It may reduce the output allowance or decline the call. Even an interrupted call can cost money. The browser estimate can differ from the provider’s bill.

By default the page stores usage in localStorage with an in-memory fallback. A custom `SpendStore` implements **synchronous** `get()` (string or `null`) and `set(value)` (store the string unchanged). When `set` throws, the page counts what wasn’t stored and stores it with a later `set`. Reuse the store across embeds that should share the estimate. Apply the actual account limits on your server.

## Error reports

Set `forwardErrors` to a URL to receive JSON batches of `{ app, reports }`. This is separate from a load failure in `onError` or an entry in `onLog`. Limit request sizes and rates before reading a body. The sender targets at most 32 KiB per batch.

Expect the first batch after about five seconds. The embed groups repeats by code and message and sends their counts at most once a minute. It tracks up to 500 distinct reports. Hiding the page or destroying the embed sends pending reports early. A browser can still drop them as it closes.

```js
import { readErrorReports } from "@alto-os/shell/server";

export function countReports(body) {
  const reports = readErrorReports(body);
  if (!reports) return new Response("Invalid batch", { status: 400 });
  const count = reports.reduce((total, report) => total + report.count, 0);
  return Response.json({ count }, { status: 202 });
}
```

`readErrorReports(body)` returns `undefined` if `reports` is missing, isn’t an array or exceeds 20 entries. It skips invalid entries, so an empty result is possible. Each `ErrorReport` has the following fields.

| Field | Accepted value |
| --- | --- |
| `code` | 1 to 60 lowercase ASCII letters, digits, slashes, underscores or hyphens |
| `message` | Up to 300 characters. An address in it keeps its host and a build file’s path, but no other path, no name or password, and nothing from a query or fragment on, the words after it included |
| `route?` | A path starting with `/`, up to 200 characters, without query or fragment |
| `count` | A positive safe integer |

The helper doesn’t authenticate the claimed app or prove an event occurred. Batches can be duplicated or lost. Keep messages and routes private, avoid putting user content in errors and collect only what you need. [Try the reporting example](#/error-reports).
