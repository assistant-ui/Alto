import { streamText } from "ai";

// A plain model string: the AI SDK's default provider (Vercel AI Gateway on
// Vercel; appOS's gateway when built for appOS) resolves it.
export async function POST(req: Request) {
  const { prompt } = (await req.json()) as { prompt: string };
  const result = streamText({ model: "openai/gpt-5", prompt, abortSignal: req.signal });
  return result.toTextStreamResponse();
}
