import { createAnthropic } from "@ai-sdk/anthropic";
import { aiErrorResponse, aiResponse } from "@assistant-ui/appos-host/server";

// The key stays on the server. Without one, every call fails with "unavailable", which the app shows.
const apiKey = process.env.ANTHROPIC_API_KEY;
const anthropic = apiKey ? createAnthropic({ apiKey }) : undefined;

export async function POST(request: Request) {
  if (!anthropic) return aiErrorResponse(503, "unavailable", "This site has no AI key set up.");
  // The server picks the model; the app's hint is only a hint. Anyone can call this URL, not just the app: rate-limit
  // and budget it as you would any public endpoint.
  return aiResponse(await request.json(), { model: () => anthropic("claude-haiku-5-5"), signal: request.signal });
}
