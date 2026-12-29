// Stateless Anthropic Messages policy, pricing, and usage parsing for the runner's key proxy: request shape checks,
// token extraction, upstream and hop-by-hop header filtering, token-budget pricing, and SSE/JSON usage tapping.
import type { IncomingHttpHeaders, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { Transform } from "node:stream";

/**
 * The two paths Claude Code calls, compared raw (`..`, `%2e` and `\` would reach other endpoints once a URL parsed
 * them). Anything else, the Batches and Files APIs included, is 404.
 */
export const MESSAGES = "/v1/messages";
export const COUNT = "/v1/messages/count_tokens";
/** The largest max_tokens a request may ask for: what Claude Code asks for (08 E6). */
const MAX_TOKENS = 128_000;
/** What an image is counted as, whatever its size: its base64 would count hundreds of times more as text. */
const IMAGE_TOKENS = 1_600;
/** A Haiku prompt past LONG_PROMPT tokens is billed at LONG_RATE times the price. */
const LONG_PROMPT = 100_000;
const LONG_RATE = 5;
/** An output token is billed at OUTPUT_RATE times an input token's price. */
export const OUTPUT_RATE = 5;
/** Headers of one hop only (RFC 9110 7.6.1), never passed back from upstream; besides these, proxy-*. */
const HOP = new Set(["connection", "keep-alive", "te", "trailer", "transfer-encoding", "upgrade"]);
/**
 * The client's headers that go upstream: what Claude Code's requests describe themselves with. Nothing else, so no
 * credential, cookie or a gateway's own control headers (x-portkey-*, cf-aig-*, x-forwarded-for) get through.
 */
const FORWARDED = /^(content-type|accept|user-agent|anthropic-.+|x-claude-code-.+|x-app|x-stainless-.+)$/;
/**
 * The betas passed on: those Claude Code 2.1.337 sends on a short craft run, and token-counting, which its count_tokens
 * always adds. Any other is dropped from the header, since one may bill past what the body shows (message threads bill
 * a stored conversation): its feature is off, and a body that needs it gets Anthropic's own 400, billed nothing. Claude
 * Code sends others on paths a short run doesn't take (fallback-credit when it compacts) and works without them.
 * Recheck with the Claude Code pin (Dockerfile).
 */
const BETAS = new Set([
  "advanced-tool-use-2025-11-20",
  "claude-code-20250219",
  "context-management-2025-06-27",
  "effort-2025-11-24",
  "interleaved-thinking-2025-05-14",
  "mid-conversation-tool-changes-2026-07-01",
  "per-turn-control-2026-07-01",
  "thinking-display-updates-2026-08-18",
  "thinking-token-count-2026-05-13",
  "token-counting-2024-11-01",
]);

/** What an answer says it used (Messages' usage): only numbers count. */
export interface Usage {
  input_tokens?: number;
  cache_creation_input_tokens?: number;
  /** Of the cache writes, those kept an hour: they cost twice the input price, and a 5-minute one 1.25 times it. */
  cache_creation?: { ephemeral_1h_input_tokens?: number };
  cache_read_input_tokens?: number;
  output_tokens?: number;
  /** Each step of a request that took several (a compaction, then the message): the top-level counts only the last. */
  iterations?: Usage[];
}

export const count = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0);
/** What `usage` counts against a budget, in input tokens' worth: an output token counts OUTPUT_RATE of them. */
export const charge = (usage: Usage, model: string): number => {
  const one = (u: Usage) => {
    const input = count(u.input_tokens);
    const written = count(u.cache_creation_input_tokens);
    const hour = count(u.cache_creation?.ephemeral_1h_input_tokens);
    const read = count(u.cache_read_input_tokens);
    return rateOf(model, input + written + read) * (input + Math.ceil(Math.max(0, written - hour) * 1.25) + 2 * hour + OUTPUT_RATE * count(u.output_tokens) + Math.ceil(read / 10));
  };
  return Array.isArray(usage.iterations) ? Math.max(one(usage), usage.iterations.reduce((n, it) => n + one(it ?? {}), 0)) : one(usage);
};
/** What a prompt's tokens cost against others': a Haiku prompt past LONG_PROMPT tokens costs LONG_RATE times as much. */
export const rateOf = (model: string, prompt: number) => (/^claude-haiku-/.test(model) && prompt > LONG_PROMPT ? LONG_RATE : 1);

/** The run's token from a request: `Authorization: Bearer` (ANTHROPIC_AUTH_TOKEN's) or `x-api-key`. */
export const tokenOf = (headers: IncomingHttpHeaders): string => {
  const auth = headers.authorization;
  if (auth?.startsWith("Bearer ")) return auth.slice("Bearer ".length);
  const key = headers["x-api-key"];
  return typeof key === "string" ? key : "";
};

/** What a request goes upstream with: Claude Code's own headers (FORWARDED), its betas in BETAS, the key, and its body's length. */
export const sent = (headers: IncomingHttpHeaders, length: number, apiKey: string) => {
  const betas = String(headers["anthropic-beta"] ?? "").split(",").map((b) => b.trim()).filter((b) => BETAS.has(b));
  return {
    ...Object.fromEntries(Object.entries(headers).filter(([name]) => FORWARDED.test(name) && name !== "anthropic-beta")),
    ...(betas.length && { "anthropic-beta": betas.join(",") }),
    "x-api-key": apiKey,
    "accept-encoding": "identity",
    "content-length": String(length),
  };
};

/** An answer's headers without the ones of one hop: those RFC 9110 names, proxy-*, and any `Connection` names. */
export function passed(headers: IncomingHttpHeaders): OutgoingHttpHeaders {
  const named = new Set(String(headers.connection ?? "").toLowerCase().split(",").map((h) => h.trim()));
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP.has(name) && !named.has(name) && !name.startsWith("proxy-")));
}

/** Answers with an error as Anthropic's API does; Claude Code retries only what `retry` allows. */
export function refuse(res: ServerResponse, status: number, type: string, message: string, retry = false) {
  if (res.headersSent) return void res.destroy();
  res.writeHead(status, { "content-type": "application/json", "x-should-retry": String(retry), connection: "close" }).end(JSON.stringify({ type: "error", error: { type, message } }));
}

type Block = { type?: unknown; content?: unknown; source?: { type?: unknown; data?: unknown; content?: unknown } };
/** The blocks a block holds where an image is an image: a tool result's, and a document's of its own content. */
const inner = (b: Block): Block[] => {
  const held = b?.type === "tool_result" ? b.content : b?.source?.type === "content" ? b.source.content : undefined;
  return Array.isArray(held) ? (held as Block[]).flatMap((c) => [c, ...inner(c)]) : [];
};
/** The content blocks of `messages`: each message's, and those they hold (never what a tool_use's input looks like). */
const blocksOf = (messages: unknown): Block[] =>
  (Array.isArray(messages) ? messages : []).flatMap((m: { content?: unknown }) => (Array.isArray(m?.content) ? (m.content as Block[]) : [])).flatMap((b) => [b, ...inner(b)]);

/**
 * Why a request's body won't be passed on (the run's builder never sends these), or the body to pass on and what it
 * may cost: its prompt's tokens, about a byte's third (an image a flat IMAGE_TOKENS), and its max_tokens (none to
 * count tokens). The body passed on is the one checked, written out again: a key the client sent twice, which a
 * parser that keeps the first would read differently, goes once.
 */
export function shapeOf(path: string, headers: IncomingHttpHeaders, raw: Buffer, models: RegExp): { refused: string } | { body: Buffer; model: string; prompt: number; maxTokens: number } {
  if (headers["content-encoding"] !== undefined) return { refused: "A request body is sent unencoded here." };
  let request: Record<string, unknown>;
  try {
    request = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
  } catch {
    return { refused: "The request body isn't JSON." };
  }
  if (typeof request !== "object" || request === null) return { refused: "The request body isn't a JSON object." };
  if (request.speed !== undefined && request.speed !== "standard") return { refused: "Only the standard speed is allowed here." };
  if (request.inference_geo !== undefined) return { refused: "inference_geo isn't allowed here." };
  if (typeof request.model !== "string" || !models.test(request.model)) return { refused: "Only Claude Code's own models are allowed here." };
  // What Anthropic would fetch or run on its side, billed past what the body shows.
  // (fallbacks: other models' attempts, billed beyond the usage the answer gives; thread: a stored conversation, billed
  // whole but not in the body. Claude Code sends neither.)
  if (request.mcp_servers !== undefined || request.container !== undefined || request.fallbacks !== undefined || request.thread !== undefined) return { refused: "mcp_servers, container, fallbacks and thread aren't allowed here." };
  const blocks = blocksOf(request.messages);
  if (blocks.some((b) => b?.source?.type === "url" || b?.source?.type === "file")) return { refused: "Content is sent in the request here, not by URL or file." };
  const tools = Array.isArray(request.tools) ? (request.tools as { type?: unknown }[]) : [];
  if (tools.some((t) => t?.type !== undefined && t.type !== "custom")) return { refused: "Only custom tools are allowed here: no server tools." };
  const maxTokens = path === COUNT ? 0 : request.max_tokens;
  if (path === MESSAGES && !(Number.isSafeInteger(maxTokens) && (maxTokens as number) >= 1 && (maxTokens as number) <= MAX_TOKENS)) return { refused: `max_tokens is a whole number from 1 to ${MAX_TOKENS} here.` };
  const images = blocks.filter((b) => b?.type === "image" && b.source?.type === "base64" && typeof b.source.data === "string");
  const imageBytes = images.reduce((n, b) => n + (b.source!.data as string).length, 0);
  const body = Buffer.from(JSON.stringify(request));
  return { body, model: request.model, prompt: Math.ceil((body.length - imageBytes) / 3) + images.length * IMAGE_TOKENS, maxTokens: maxTokens as number };
}

/**
 * A stream that passes an answer on unchanged and reads its usage on the way: from an event stream, message_start's
 * then each message_delta's (cumulative, so the last wins), lines split anywhere; from a JSON answer, its usage at the
 * end. `seen` gets it each time, `final` once the answer said how many it output.
 */
export function usageTap(sse: boolean, seen: (usage: Usage, final: boolean) => void): Transform {
  const decoder = new TextDecoder();
  let rest = "";
  let usage: Usage = {};
  const read = (line: string) => {
    const data = /^data: ?(.*?)\r?$/.exec(line)?.[1];
    if (!data) return;
    try {
      const event = JSON.parse(data) as { type?: string; message?: { usage?: Usage }; usage?: Usage };
      if (event.type === "message_start") seen((usage = { ...event.message?.usage }), false);
      if (event.type === "message_delta" && event.usage) seen((usage = { ...usage, ...event.usage }), true);
    } catch {
      // Not an event of ours.
    }
  };
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      rest += decoder.decode(chunk, { stream: true });
      if (sse) {
        const lines = rest.split("\n");
        rest = lines.pop()!;
        lines.forEach(read);
      }
      done(null, chunk);
    },
    flush(done) {
      rest += decoder.decode();
      if (sse) read(rest);
      else {
        try {
          const answer = JSON.parse(rest) as { usage?: Usage };
          if (answer.usage) seen(answer.usage, true);
        } catch {
          // No usage to read.
        }
      }
      done();
    },
  });
}
