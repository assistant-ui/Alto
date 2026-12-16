import { createAnthropic } from "@ai-sdk/anthropic";
import { aiErrorResponse, aiResponse } from "@assistant-ui/appos-host/server";

// The key stays on the server. Without one, every call fails with "unavailable", which the app shows.
const apiKey = process.env.ANTHROPIC_API_KEY;
const anthropic = apiKey ? createAnthropic({ apiKey }) : undefined;

/** The most one call may write, whatever it asks for. */
const MAX_OUTPUT_TOKENS = 4096;

// A stand-in rate limit: 20 calls a minute for the whole server, in memory. Replace it for production with a limit per
// user or IP kept in your platform's store, and a spend budget.
const CALLS_PER_MINUTE = 20;
let minute = { start: 0, calls: 0 };
function overLimit(): boolean {
  const now = Date.now();
  if (now - minute.start >= 60_000) minute = { start: now, calls: 0 };
  return ++minute.calls > CALLS_PER_MINUTE;
}

export async function POST(request: Request) {
  if (!anthropic) return aiErrorResponse(503, "unavailable", "This site has no AI key set up.");
  // Only this site's own page: another site's page in the same browser (a no-cors POST to localhost while the dev server
  // runs, say) is refused. A direct caller can set any header, so the cap and the limit below still apply.
  if (request.headers.get("sec-fetch-site") !== "same-origin") return aiErrorResponse(403, "denied", "Only this site's own page calls its AI.");
  if (overLimit()) return aiErrorResponse(429, "rate-limited", "Too many AI calls. Try again in a minute.");
  // The server picks the model; the app's hint is only a hint.
  const body = (await request.json()) as { options?: { maxOutputTokens?: unknown } } | null;
  const options = body?.options;
  if (options && typeof options === "object") options.maxOutputTokens = Math.min(Number(options.maxOutputTokens) || MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS);
  return aiResponse(body, { model: () => anthropic("claude-haiku-5-5"), signal: request.signal });
}
