// AI Gateway's LiveWorker (alto.actors.Gateway): the person's home file, holding their AI provider keys, and the app
// that serves every other app's AI calls once the person makes it their AI gateway (Alto Settings, Roles; the
// manifest's alto.roles: ["ai-gateway"]).
//
//   The host's calls (POST /alto/ai-gateway/v1/language-model, the AI SDK gateway's wire protocol, as Alto's own
//   gateway answers it: workers/cloud/ai.ts): only with env.alto.caller().serving, which the host sets on its own call
//   for the role and no client can, naming the app that called. Served by the provider the model names, or the first
//   provider with a key. A provider may hold several keys, which take turns (./keys.ts): one refused or rate limited
//   rests, and the call goes on to the next before any of its answer is sent.
//   The page's calls (RPC, the owner's only): keys() (each key's hint, never a key), setKey (adds one), removeKey(id),
//   usage().
//   Agents (MCP, the file's address + /mcp; manifest alto.mcp): usage {}, the owner's only, as the page's usage().
//   Keys have no tool: they stay on the page's RPC, so no agent ever handles one.
//
// Keys live in this file's SQLite and leave it only as the apiKey of a model call; nothing returns or logs one.
import { DurableObject } from "cloudflare:workers";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
// The same option rules as Alto's own gateway (no imports there; it bundles as is).
import { MAX_AI_REQUEST, sanitizeAiOptions, withRefusalFallback } from "../../../../workers/dashboard/src/lib/ai-call";
import { callMeter } from "../../../../workers/dashboard/src/lib/ai-spend";
import { StatewireReject } from "statewire/host";
import { tool } from "statewire/mcp";
import { mcpTools, rolesOf } from "../../../shared/mcp.ts";
import { keyFault, MAX_KEYS, nextKey, restUntil, withKeys, type Rest } from "./keys";
import { PROVIDERS, type Provider } from "./providers";

/** The paths the host sends the role's calls to (workers/dashboard/src/lib/roles.ts AI_GATEWAY_PATH), and the one before the Alto rename. */
const ROLE_PATHS = new Set(["/alto/ai-gateway/v1/language-model", "/appos/ai-gateway/v1/language-model"]);

const ORDER = Object.keys(PROVIDERS) as Provider[];
const isProvider = (v: unknown): v is Provider => typeof v === "string" && Object.hasOwn(PROVIDERS, v);

/** The most one call may write, and what it writes unless it asks: as Alto's own gateway. */
const MAX_OUTPUT_TOKENS = 128_000;
const DEFAULT_OUTPUT_TOKENS = 4096;

export interface SavedKey {
  id: number;
  provider: Provider;
  /** "…a1b2": enough to recognize it, never to use it. */
  hint: string;
  added: number;
  /** Resting until `restUntil` (ms) because the provider refused or limited it; calls go to the provider's other keys. */
  rest?: { why: Rest; until: number };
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
type AltoHost = { caller(): Caller | undefined };

const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const tokens = (v: unknown) => (typeof v === "number" ? num(v) : num((v as { total?: unknown } | undefined)?.total));

function gatewayError(status: number, type: string, message: string, code?: string): Response {
  return Response.json({ error: { message, type, ...(code ? { code } : {}) } }, { status, headers: { "cache-control": "no-store" } });
}

function plain(e: unknown): { message: string; status?: number; retryAfter?: string } {
  const err = e as { message?: unknown; statusCode?: unknown; responseHeaders?: Record<string, string> } | undefined;
  const retryAfter = err?.responseHeaders?.["retry-after"];
  return {
    message: String(err?.message ?? e).slice(0, 2000),
    status: typeof err?.statusCode === "number" ? err.statusCode : undefined,
    retryAfter: typeof retryAfter === "string" ? retryAfter : undefined,
  };
}

export class Gateway extends DurableObject {
  #sql = (() => {
    const sql = this.ctx.storage.sql;
    // provider_keys: a provider's keys, many each. `used` orders their turns; a key refused or limited rests until
    // rest_until. It replaced keys (one per provider), whose rows move over once.
    this.ctx.storage.transactionSync(() => {
      sql.exec(
        `CREATE TABLE IF NOT EXISTS provider_keys (id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT NOT NULL, key TEXT NOT NULL, hint TEXT NOT NULL, added INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, rest TEXT, rest_until INTEGER NOT NULL DEFAULT 0, UNIQUE (provider, key))`,
      );
      if (sql.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'keys'`).toArray().length) {
        sql.exec(`INSERT OR IGNORE INTO provider_keys (provider, key, hint, added) SELECT provider, key, hint, added FROM keys`);
        sql.exec(`DROP TABLE keys`);
      }
      sql.exec(`CREATE TABLE IF NOT EXISTS usage (day TEXT NOT NULL, app TEXT NOT NULL, calls INTEGER NOT NULL, input INTEGER NOT NULL, output INTEGER NOT NULL, PRIMARY KEY (day, app))`);
    });
    return sql;
  })();

  #caller(): Caller | undefined {
    return (this.env as { alto?: AltoHost }).alto?.caller();
  }

  #owner() {
    if (this.#caller()?.role !== "owner") throw new Error("Only this file's owner manages its keys.");
  }

  // --- The page (RPC)

  /** Each provider's keys, in the order they were added. */
  keys(): SavedKey[] {
    this.#owner();
    const now = Date.now();
    return this.#sql
      .exec(`SELECT id, provider, hint, added, rest, rest_until FROM provider_keys ORDER BY id`)
      .toArray()
      .map((r) => ({
        id: r.id as number,
        provider: r.provider as Provider,
        hint: r.hint as string,
        added: r.added as number,
        ...((r.rest_until as number) > now ? { rest: { why: r.rest as Rest, until: r.rest_until as number } } : {}),
      }))
      .sort((a, b) => ORDER.indexOf(a.provider) - ORDER.indexOf(b.provider));
  }

  /** Adds a key to the provider's turns. Saving one it has again takes it out of its rest. */
  setKey(provider: unknown, key: unknown): SavedKey[] {
    this.#owner();
    if (!isProvider(provider)) throw new Error("Pick Anthropic, OpenAI or Google.");
    const k = typeof key === "string" ? key.trim() : "";
    const { name, placeholder, shape } = PROVIDERS[provider];
    if (!shape.test(k)) throw new Error(`That doesn't look like a key for ${name} (${placeholder}).`);
    const had = this.#sql.exec(`SELECT key FROM provider_keys WHERE provider = ?`, provider).toArray();
    if (had.length >= MAX_KEYS && !had.some((r) => r.key === k)) throw new Error(`${name} holds ${MAX_KEYS} keys at most. Remove one first.`);
    this.#sql.exec(
      `INSERT INTO provider_keys (provider, key, hint, added) VALUES (?, ?, ?, ?) ON CONFLICT (provider, key) DO UPDATE SET rest = NULL, rest_until = 0`,
      provider,
      k,
      `…${k.slice(-4)}`,
      Date.now(),
    );
    return this.keys();
  }

  removeKey(id: unknown): SavedKey[] {
    this.#owner();
    this.#sql.exec(`DELETE FROM provider_keys WHERE id = ?`, Number(id));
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
    if (!ROLE_PATHS.has(new URL(request.url).pathname)) return new Response("Not found", { status: 404 });
    const caller = this.#caller();
    // Only the host's own call for the role carries serving, and only to its owner's home file.
    if (caller?.serving?.role !== "ai-gateway" || caller.role !== "owner") return gatewayError(403, "invalid_request_error", "Only Alto sends AI calls here.");
    if (request.method !== "POST") return gatewayError(404, "not_found", "POST a language model call.");
    return this.#call(request, caller.serving.app);
  }

  /** The provider and model for a call that asked for `id` ("openai/gpt-5"): that provider, if it has a key, else the first one that has. */
  #pick(id: string | null): { provider: Provider; model: string } | undefined {
    const saved = new Set(this.#sql.exec(`SELECT DISTINCT provider FROM provider_keys`).toArray().map((r) => r.provider as Provider));
    const m = /^([a-z]+)\/(.{1,100})$/.exec(id ?? "");
    const asked = m && isProvider(m[1]) ? m[1] : undefined;
    if (asked && saved.has(asked)) return { provider: asked, model: asked === "anthropic" ? m![2]!.replace(/\./g, "-") : m![2]! };
    const first = ORDER.find((p) => saved.has(p));
    return first && { provider: first, model: PROVIDERS[first].model };
  }

  /** The provider's key whose turn it is (./keys.ts nextKey), now marked used, so a call alongside gets the next. */
  #nextKey(provider: Provider, tried: ReadonlySet<number>): { id: number; key: string; resting: boolean } | undefined {
    const rows = this.#sql.exec(`SELECT id, key, used, rest_until FROM provider_keys WHERE provider = ?`, provider).toArray();
    const turn = nextKey(
      rows.map((r) => ({ id: r.id as number, used: r.used as number, restUntil: r.rest_until as number })),
      tried,
      Date.now(),
    );
    if (!turn) return undefined;
    this.#sql.exec(`UPDATE provider_keys SET used = (SELECT COALESCE(MAX(used), 0) + 1 FROM provider_keys) WHERE id = ?`, turn.id);
    return { id: turn.id, key: rows.find((r) => r.id === turn.id)!.key as string, resting: turn.restUntil > Date.now() };
  }

  #model(provider: Provider, model: string, key: string) {
    if (provider === "anthropic") return createAnthropic({ apiKey: key })(model);
    if (provider === "openai") return createOpenAI({ apiKey: key })(model);
    return createGoogleGenerativeAI({ apiKey: key })(model);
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
    const modelWith = (key: string) => this.#model(picked.provider, picked.model, key);
    const opts = { ...options, abortSignal: request.signal } as Parameters<ReturnType<typeof modelWith>["doStream"]>[0];
    const name = PROVIDERS[picked.provider].name;
    const streaming = request.headers.get("ai-language-model-streaming") === "true";
    let tries = 0;
    // Counted once, however the call ends: its usage, or for one stopped or cut off, what it sent and streamed (the
    // provider bills those either way), as Alto's own gateway charges it. Nothing for a call refused before answering.
    const meter = callMeter(options);
    let counted = false;
    const count = () => {
      if (counted) return;
      counted = true;
      this.#count(app, meter.usage(picked.model));
    };
    try {
      // Each try ends where the answer starts (doGenerate's whole answer, doStream's first response), so a key that
      // fails hands the call to the next before anything reaches the app.
      const answer = await withKeys({
        next: (tried) => this.#nextKey(picked.provider, tried),
        call: async ({ id, key, resting }) => {
          tries++;
          const model = modelWith(key);
          const answer = streaming ? { kind: "stream" as const, stream: (await model.doStream(opts)).stream } : { kind: "generated" as const, generated: await model.doGenerate(opts) };
          // Every key was resting, and this one works again.
          if (resting) this.#sql.exec(`UPDATE provider_keys SET rest = NULL, rest_until = 0 WHERE id = ?`, id);
          return answer;
        },
        fault: (e) => keyFault(picked.provider, plain(e).status, plain(e).message),
        rest: ({ id }, why, e) =>
          void this.#sql.exec(`UPDATE provider_keys SET rest = ?, rest_until = ? WHERE id = ?`, why, restUntil(why, plain(e).retryAfter, Date.now()), id),
        signal: request.signal,
      });
      if (answer.kind === "generated") {
        const { content, finishReason, usage, providerMetadata, warnings } = answer.generated;
        meter.part({ type: "finish", usage, providerMetadata });
        count();
        return Response.json({ content, finishReason, usage, providerMetadata, warnings }, { headers: { "cache-control": "no-store" } });
      }
      const { stream } = answer;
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
      if (keyFault(picked.provider, status, message) === "refused")
        return gatewayError(403, "invalid_request_error", tries > 1 ? `${name} refused or limited every key saved in AI Gateway.` : `${name} refused the key saved in AI Gateway.`, "bad-key");
      if (status === 429) return gatewayError(429, "rate_limit_exceeded", message);
      if (status === 400 || status === 404) return gatewayError(400, "invalid_request_error", message);
      return gatewayError(502, "internal_server_error", message);
    }
  }
}
