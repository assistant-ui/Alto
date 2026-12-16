// AI Gateway's LiveWorker (appos.actors.Gateway): the person's home file, holding their AI provider keys, and the app
// that serves every other app's AI calls once the person makes it their AI gateway (appOS Settings, Roles; the
// manifest's appos.roles: ["ai-gateway"]).
//
//   The host's calls (POST /appos/ai-gateway/v1/language-model, the AI SDK gateway's wire protocol, as appOS's own
//   gateway answers it: workers/cloud/ai.ts): only with env.appos.caller().serving, which the host sets on its own call
//   for the role and no client can, naming the app that called. Served with the key of the provider the model names,
//   or the first provider with a key.
//   The page's calls (RPC, the owner's only): keys() (each provider's hint, never a key), setKey, removeKey, usage().
//   Agents (MCP, the file's address + /mcp; manifest appos.mcp): usage {}, the owner's only, as the page's usage().
//   Keys have no tool: they stay on the page's RPC, so no agent ever handles one.
//
// Keys live in this file's SQLite and leave it only as the apiKey of a model call; nothing returns or logs one.
import { DurableObject } from "cloudflare:workers";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
// The same option rules as appOS's own gateway (no imports there; it bundles as is).
import { MAX_AI_REQUEST, sanitizeAiOptions, withRefusalFallback } from "../../../../workers/dashboard/src/lib/ai-call";
import { callMeter } from "../../../../workers/dashboard/src/lib/ai-spend";
import { StatewireReject } from "statewire/host";
import { tool } from "statewire/mcp";
import { mcpTools, rolesOf } from "../../../shared/mcp.ts";
import { PROVIDERS, type Provider } from "./providers";

/** The path the host sends the role's calls to (workers/dashboard/src/lib/roles.ts AI_GATEWAY_PATH). */
const ROLE_PATH = "/appos/ai-gateway/v1/language-model";

const ORDER = Object.keys(PROVIDERS) as Provider[];
const isProvider = (v: unknown): v is Provider => typeof v === "string" && Object.hasOwn(PROVIDERS, v);

/** The most one call may write, and what it writes unless it asks: as appOS's own gateway. */
const MAX_OUTPUT_TOKENS = 128_000;
const DEFAULT_OUTPUT_TOKENS = 4096;

export interface SavedKey {
  provider: Provider;
  /** "…a1b2": enough to recognize it, never to use it. */
  hint: string;
  added: number;
}

export interface Usage {
  day: string;
  /** The calling app: a DID, or an app from a URL by its URL. */
  app: string;
  calls: number;
  /** As the provider reported them; for a call stopped or cut off before its finish, what it sent and streamed, estimated. */
  inputTokens: number;
  outputTokens: number;
}

type Caller = { user?: string; role?: string; serving?: { role: string; app: string } };
type Appos = { caller(): Caller | undefined };

const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const tokens = (v: unknown) => (typeof v === "number" ? num(v) : num((v as { total?: unknown } | undefined)?.total));

function gatewayError(status: number, type: string, message: string, code?: string): Response {
  return Response.json({ error: { message, type, ...(code ? { code } : {}) } }, { status, headers: { "cache-control": "no-store" } });
}

function plain(e: unknown): { message: string; status?: number } {
  const err = e as { message?: unknown; statusCode?: unknown } | undefined;
  return { message: String(err?.message ?? e).slice(0, 2000), status: typeof err?.statusCode === "number" ? err.statusCode : undefined };
}

export class Gateway extends DurableObject {
  #sql = (() => {
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS keys (provider TEXT PRIMARY KEY, key TEXT NOT NULL, hint TEXT NOT NULL, added INTEGER NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS usage (day TEXT NOT NULL, app TEXT NOT NULL, calls INTEGER NOT NULL, input INTEGER NOT NULL, output INTEGER NOT NULL, PRIMARY KEY (day, app))`);
    return sql;
  })();

  #caller(): Caller | undefined {
    return (this.env as { appos?: Appos }).appos?.caller();
  }

  #owner() {
    if (this.#caller()?.role !== "owner") throw new Error("Only this file's owner manages its keys.");
  }

  // --- The page (RPC)

  keys(): SavedKey[] {
    this.#owner();
    return this.#sql
      .exec(`SELECT provider, hint, added FROM keys`)
      .toArray()
      .map((r) => ({ provider: r.provider as Provider, hint: r.hint as string, added: r.added as number }))
      .sort((a, b) => ORDER.indexOf(a.provider) - ORDER.indexOf(b.provider));
  }

  setKey(provider: unknown, key: unknown): SavedKey[] {
    this.#owner();
    if (!isProvider(provider)) throw new Error("Pick Anthropic, OpenAI or Google.");
    const k = typeof key === "string" ? key.trim() : "";
    if (!PROVIDERS[provider].shape.test(k)) throw new Error(`That doesn't look like a key for ${PROVIDERS[provider].name} (${PROVIDERS[provider].placeholder}).`);
    this.#sql.exec(`INSERT OR REPLACE INTO keys (provider, key, hint, added) VALUES (?, ?, ?, ?)`, provider, k, `…${k.slice(-4)}`, Date.now());
    return this.keys();
  }

  removeKey(provider: unknown): SavedKey[] {
    this.#owner();
    this.#sql.exec(`DELETE FROM keys WHERE provider = ?`, String(provider));
    return this.keys();
  }

  /** The last 30 days' calls by app, newest first. */
  usage(): Usage[] {
    this.#owner();
    this.#sql.exec(`DELETE FROM usage WHERE day < ?`, utcDay(Date.now() - 30 * 86_400_000));
    return this.#sql
      .exec(`SELECT day, app, calls, input, output FROM usage ORDER BY day DESC, calls DESC`)
      .toArray()
      .map((r) => ({ day: r.day as string, app: r.app as string, calls: r.calls as number, inputTokens: r.input as number, outputTokens: r.output as number }));
  }

  #mcp?: (request: Request) => Promise<Response>;

  /** The file's MCP server (apps/shared/mcp.ts): the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    this.#mcp ??= mcpTools(
      {
        name: "aigateway",
        instructions: "The person's AI gateway: their provider keys serve every app's AI calls. usage reads which apps called and the tokens they used, per day. Keys are managed only on the page.",
        tools: {
          usage: tool({
            description: "The last 30 days' AI calls by app and UTC day, newest first: { day, app, calls, inputTokens, outputTokens }. app is the calling app's DID, or its URL. Owner only.",
            parameters: { type: "object", properties: {} },
            annotations: { readOnlyHint: true },
            execute: (_, { caller }) => {
              if (!rolesOf(caller).includes("owner")) throw new StatewireReject("Only this file's owner reads its usage.", { code: "forbidden" });
              return { usage: this.usage() };
            },
          }),
        },
      },
      this.env,
      this.ctx.storage.sql,
    );
    return this.#mcp(request);
  }

  // --- The host's calls for the role

  async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname !== ROLE_PATH) return new Response("Not found", { status: 404 });
    const caller = this.#caller();
    // Only the host's own call for the role carries serving, and only to its owner's home file.
    if (caller?.serving?.role !== "ai-gateway" || caller.role !== "owner") return gatewayError(403, "invalid_request_error", "Only appOS sends AI calls here.");
    if (request.method !== "POST") return gatewayError(404, "not_found", "POST a language model call.");
    return this.#call(request, caller.serving.app);
  }

  /** The provider and model for a call that asked for `id` ("openai/gpt-5"), and its key: that provider's, else the first one saved. */
  #pick(id: string | null): { provider: Provider; model: string; key: string } | undefined {
    const saved = new Map(this.#sql.exec(`SELECT provider, key FROM keys`).toArray().map((r) => [r.provider as Provider, r.key as string]));
    const m = /^([a-z]+)\/(.{1,100})$/.exec(id ?? "");
    const asked = m && isProvider(m[1]) ? m[1] : undefined;
    if (asked && saved.has(asked)) {
      const model = asked === "anthropic" ? m![2]!.replace(/\./g, "-") : m![2]!;
      return { provider: asked, model, key: saved.get(asked)! };
    }
    const first = ORDER.find((p) => saved.has(p));
    return first && { provider: first, model: PROVIDERS[first].model, key: saved.get(first)! };
  }

  #model(p: { provider: Provider; model: string; key: string }) {
    if (p.provider === "anthropic") return createAnthropic({ apiKey: p.key })(p.model);
    if (p.provider === "openai") return createOpenAI({ apiKey: p.key })(p.model);
    return createGoogleGenerativeAI({ apiKey: p.key })(p.model);
  }

  #count(app: string, usage: unknown) {
    const u = usage as { inputTokens?: unknown; outputTokens?: unknown } | undefined;
    this.#sql.exec(
      `INSERT INTO usage (day, app, calls, input, output) VALUES (?, ?, 1, ?, ?) ON CONFLICT (day, app) DO UPDATE SET calls = calls + 1, input = input + excluded.input, output = output + excluded.output`,
      utcDay(),
      app.slice(0, 2048),
      tokens(u?.inputTokens),
      tokens(u?.outputTokens),
    );
  }

  async #call(request: Request, app: string): Promise<Response> {
    const text = await request.text();
    if (text.length > MAX_AI_REQUEST) return gatewayError(413, "invalid_request_error", "The AI request is over 4 MB.");
    let options: Record<string, unknown>;
    try {
      options = sanitizeAiOptions(JSON.parse(text));
    } catch (e) {
      return gatewayError(400, "invalid_request_error", plain(e).message);
    }
    const picked = this.#pick(request.headers.get("ai-language-model-id"));
    if (!picked) return gatewayError(403, "invalid_request_error", "Add a provider key in AI Gateway first.", "no-key");
    const asked = Number(options.maxOutputTokens);
    options.maxOutputTokens = Number.isFinite(asked) && asked > 0 ? Math.min(Math.floor(asked), MAX_OUTPUT_TOKENS) : DEFAULT_OUTPUT_TOKENS;
    if (picked.provider === "anthropic") withRefusalFallback(options, picked.model);
    else delete options.providerOptions;
    const model = this.#model(picked);
    const opts = { ...options, abortSignal: request.signal } as Parameters<typeof model.doStream>[0];
    const name = PROVIDERS[picked.provider].name;
    // Counted once, however the call ends: its usage, or for one stopped or cut off, what it sent and streamed (the
    // provider bills those either way), as appOS's own gateway charges it. Nothing for a call refused before answering.
    const meter = callMeter(options);
    let counted = false;
    const count = () => {
      if (counted) return;
      counted = true;
      this.#count(app, meter.usage(picked.model));
    };
    try {
      if (request.headers.get("ai-language-model-streaming") !== "true") {
        const { content, finishReason, usage, providerMetadata, warnings } = await model.doGenerate(opts);
        meter.part({ type: "finish", usage, providerMetadata });
        count();
        return Response.json({ content, finishReason, usage, providerMetadata, warnings }, { headers: { "cache-control": "no-store" } });
      }
      const { stream } = await model.doStream(opts);
      const enc = new TextEncoder();
      const reader = stream.getReader();
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          for (;;) {
            let next: ReadableStreamReadResult<{ type: string; error?: unknown; usage?: unknown }>;
            try {
              next = await reader.read();
            } catch (e) {
              count();
              controller.error(e);
              return;
            }
            if (next.done) {
              count();
              controller.close();
              return;
            }
            const part = next.value;
            meter.part(part);
            if (part.type === "raw") continue;
            if (part.type === "finish") count();
            const out = part.type === "error" ? { type: "error", error: plain(part.error).message } : part;
            controller.enqueue(enc.encode(`data: ${JSON.stringify(out)}\n\n`));
            return;
          }
        },
        async cancel(reason) {
          count();
          await reader.cancel(reason).catch(() => {});
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
    } catch (e) {
      // Stopped after it went out: the provider may have billed it.
      if (request.signal.aborted) count();
      const { message, status } = plain(e);
      if (status === 401 || status === 403) return gatewayError(403, "invalid_request_error", `${name} refused the key saved in AI Gateway.`, "bad-key");
      if (status === 429) return gatewayError(429, "rate_limit_exceeded", message);
      if (status === 400 || status === 404) return gatewayError(400, "invalid_request_error", message);
      return gatewayError(502, "internal_server_error", message);
    }
  }
}
