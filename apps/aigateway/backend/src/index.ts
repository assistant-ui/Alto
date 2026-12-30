// AI Gateway's LiveWorker (alto.actors.Gateway): the person's home file, holding their AI provider keys, and the app
// that serves every other app's AI calls once the person makes it their AI gateway (Alto Settings, Roles; the
// manifest's alto.roles: ["ai-gateway"]).
//
//   The host's calls (POST /alto/ai-gateway/v1/language-model, the AI SDK gateway's wire protocol, as Alto's own
//   gateway answers it): only with env.alto.caller().serving, which the host sets on its own call
//   for the role and no client can, naming the app that called. Served by the provider the model names; a call that names
//   no provider or model, by the first provider with a key. When the one it names has no key, or its model is no known
//   provider's, that first one takes over only where the person said so for this app (ALLOWED), else the call is
//   refused ("other-provider") and Alto asks them (POST /alto/ai-gateway/v1/instead: what it asks).
//   A provider may hold several keys: calls stay on one until it is refused or rate limited; then it rests,
//   and the call goes on to the next before any of its answer is sent.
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
import { MAX_AI_REQUEST, sanitizeAiOptions, withRefusalFallback } from "../../../../packages/protocol/src/ai-call";
import { callMeter } from "../../../../packages/ai/src/meter";
import { answerTokens, keepThinking } from "../../../../packages/ai/src/output";
import type { OtherProvider } from "../../../../packages/ai/src/providers";
import { StatewireReject } from "statewire/host";
import { tool } from "statewire/mcp";
import { mcpTools, rolesOf } from "../../../shared/mcp.ts";
import { ownerInApp } from "../../../shared/owner-in-app.ts";
import { byUse, keyFault, MAX_KEYS, modelFault, nextKey, restUntil, untilAnswer, withKeys, type Rest } from "./keys";
import { googlePicture, makesPictures, openaiPictures } from "./pictures";
import { PROVIDERS, standIn, type Provider } from "../../shared/providers";

/** The paths the host sends the role's calls to (AI_GATEWAY_PATH), and the one before the Alto rename. */
const ROLE_PATHS = new Set(["/alto/ai-gateway/v1/language-model", "/appos/ai-gateway/v1/language-model"]);

/** Which question the person is to be asked about the calling app, if any (AI_INSTEAD_PATH). */
const INSTEAD_PATH = "/alto/ai-gateway/v1/instead";
/** The person's answers for the calling app, on each of its calls: "google,!openai" (AI_INSTEAD_HEADER). */
const ALLOWED = "ai-gateway-instead";

const ORDER = Object.keys(PROVIDERS) as Provider[];
const isProvider = (v: unknown): v is Provider => typeof v === "string" && Object.hasOwn(PROVIDERS, v);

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

type Caller = { user?: string; role?: string; via?: string; web?: boolean; signed?: boolean; serving?: { role: string; app: string } };
type AltoHost = { caller(): Caller | undefined };

const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const tokens = (v: unknown) => (typeof v === "number" ? num(v) : num((v as { total?: unknown } | undefined)?.total));

function gatewayError(status: number, type: string, message: string, code?: string): Response {
  return Response.json({ error: { message, type, ...(code ? { code } : {}) } }, { status, headers: { "cache-control": "no-store" } });
}

/** `text` without any of `keys` a provider may repeat in it. */
const hide = (text: string, keys: readonly string[]) => keys.reduce((t, k) => t.replaceAll(k, "[key]"), text);

function plain(e: unknown, keys: readonly string[] = []): { message: string; status?: number; retryAfter?: string } {
  const err = e as { message?: unknown; statusCode?: unknown; responseHeaders?: Record<string, string> } | undefined;
  const retryAfter = err?.responseHeaders?.["retry-after"];
  return {
    message: hide(String(err?.message ?? e), keys).slice(0, 2000),
    status: typeof err?.statusCode === "number" ? err.statusCode : undefined,
    retryAfter: typeof retryAfter === "string" ? retryAfter : undefined,
  };
}

/** What keyFault and modelFault read of an AI SDK error: a call's has the answer's body, a stream's its data. */
function failure(e: unknown): [status: number | undefined, message: string, body: unknown] {
  const { message, status } = plain(e);
  const { responseBody, data } = (e ?? {}) as { responseBody?: unknown; data?: unknown };
  return [status, message, responseBody ?? data];
}
const faultOf = (e: unknown) => keyFault(...failure(e));

export class Gateway extends DurableObject {
  #sql = (() => {
    const sql = this.ctx.storage.sql;
    // provider_keys: a provider's keys, many each. Calls stay on the one with the largest `used`; a key refused or
    // limited rests until rest_until. It replaced keys (one per provider), whose rows move over once.
    this.ctx.storage.transactionSync(() => {
      sql.exec(
        `CREATE TABLE IF NOT EXISTS provider_keys (id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT NOT NULL, key TEXT NOT NULL, hint TEXT NOT NULL, added INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, rest TEXT, rest_until INTEGER NOT NULL DEFAULT 0, UNIQUE (provider, key))`,
      );
      if (sql.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'keys'`).toArray().length) {
        sql.exec(`INSERT OR IGNORE INTO provider_keys (provider, key, hint, added) SELECT provider, key, hint, added FROM keys`);
        sql.exec(`DROP TABLE keys`);
      }
      sql.exec(`CREATE TABLE IF NOT EXISTS usage (day TEXT NOT NULL, app TEXT NOT NULL, calls INTEGER NOT NULL, input INTEGER NOT NULL, output INTEGER NOT NULL, PRIMARY KEY (day, app))`);
      // Build 134's list of apps that needed no answer. Remove this on Jan 27, 2027.
      sql.exec(`DROP TABLE IF EXISTS before_asking`);
    });
    return sql;
  })();

  /**
   * The models a key was refused (modelFault), as "<key id> <model>", each until when it sits out their calls.
   * Only in memory: forgetting one costs a refused try, which bills nothing.
   */
  #lacks = new Map<string, number>();

  #caller(): Caller | undefined {
    return (this.env as { alto?: AltoHost }).alto?.caller();
  }

  #owner() {
    if (this.#caller()?.role !== "owner") throw new Error("Only this file's owner sees its use.");
  }

  /** The keys are the page's alone: no agent, command line or other file handles one. */
  #ownerInApp() {
    if (!ownerInApp(this.#caller())) throw new Error("Only this file's owner manages its keys, in the AI Gateway app.");
  }

  // --- The page (RPC)

  /** Each provider's keys, in the order they were added. */
  keys(): SavedKey[] {
    this.#ownerInApp();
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

  /** Adds a key, which calls move to when the ones before it rest. Saving one it has again takes it out of its rest, for every model. */
  setKey(provider: unknown, key: unknown): SavedKey[] {
    this.#ownerInApp();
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
    this.#lacks.clear();
    return this.keys();
  }

  removeKey(id: unknown): SavedKey[] {
    this.#ownerInApp();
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

  /** The file's MCP server: the platform's /mcp, with who calls. */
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
    const { pathname } = new URL(request.url);
    if (!ROLE_PATHS.has(pathname) && pathname !== INSTEAD_PATH) return new Response("Not found", { status: 404 });
    const caller = this.#caller();
    // Only the host's own call for the role carries serving, and only to its owner's home file.
    if (caller?.serving?.role !== "ai-gateway" || caller.role !== "owner") return gatewayError(403, "invalid_request_error", "Only Alto sends AI calls here.");
    if (request.method !== "POST") return gatewayError(404, "not_found", "POST a language model call.");
    if (pathname === INSTEAD_PATH) {
      const { asked } = (await request.json()) as { asked?: string };
      return Response.json(this.#question(asked) ?? null, { headers: { "cache-control": "no-store" } });
    }
    return this.#call(request, caller.serving.app);
  }

  #saved(): Set<Provider> {
    return new Set(this.#sql.exec(`SELECT DISTINCT provider FROM provider_keys`).toArray().map((r) => r.provider as Provider));
  }

  /**
   * The provider and model for a call that asked for `id` ("openai/gpt-5"): that provider, if it has a key, else the
   * first one that has. `asked`: the provider it named, or a model of none ("grok-4"), when another takes over.
   * The page and the guide (AI and voice, "Use another provider") say this too.
   */
  #pick(id: string | null): { provider: Provider; model: string; asked?: string } | undefined {
    const saved = this.#saved();
    const m = /^([\w.-]{1,40})\/(.{1,100})$/.exec(id ?? "");
    // Shown in the question and the refusal: plain characters only.
    const named = m?.[1]!.toLowerCase() ?? (id ? id.replace(/[^\w.:/-]/g, "").slice(0, 60) || "an unknown model" : undefined);
    if (isProvider(named) && saved.has(named)) {
      const model = m?.[2] ?? PROVIDERS[named].model;
      return { provider: named, model: named === "anthropic" ? model.replace(/\./g, "-") : model };
    }
    const first = standIn(saved);
    return first && { provider: first, model: PROVIDERS[first].model, ...(named ? { asked: named } : {}) };
  }

  /**
   * What to ask the person about an app whose call for `asked` was refused: whether the provider that takes over may.
   * Nothing once `asked` has a key, or with no other to take over.
   */
  #question(asked: string | undefined): OtherProvider | undefined {
    const saved = this.#saved();
    const use = standIn(saved);
    if (!use || !asked || (isProvider(asked) && saved.has(asked))) return undefined;
    const by = { use, name: PROVIDERS[use].name };
    return isProvider(asked) ? { ...by, asked: PROVIDERS[asked].name } : { ...by, asked, unknown: true };
  }

  /** The provider's keys, the current one (byUse) first. */
  #keysOf(provider: Provider) {
    return this.#sql
      .exec(`SELECT id, key, used, rest_until FROM provider_keys WHERE provider = ?`, provider)
      .toArray()
      .map((r) => ({ id: r.id as number, key: r.key as string, used: r.used as number, restUntil: r.rest_until as number }))
      .sort(byUse);
  }

  /**
   * The key a call of `model` tries next (nextKey), and the provider's current one if calls move from it once
   * that answers: only when it rests. One that just lacks the model still serves the others.
   */
  #nextKey(provider: Provider, model: string, ids: ReadonlySet<number>, tried: readonly string[]) {
    const now = Date.now();
    const keys = this.#keysOf(provider).map((k) => ({ ...k, lacksUntil: this.#lacks.get(`${k.id} ${model}`) ?? 0 }));
    // One removed and saved again during the call has a new id.
    const next = nextKey(keys.filter((k) => !tried.includes(k.key)), ids, now);
    return next && { ...next, from: keys[0]!.restUntil > now ? keys[0]!.id : undefined };
  }

  /** Calls stay on key `id` from now on: it answered. Not when a call alongside moved them since this one chose it. */
  #stayOn(provider: Provider, id: number, from: number | undefined) {
    if (id === from || this.#keysOf(provider)[0]?.id !== from) return;
    this.#sql.exec(`UPDATE provider_keys SET used = (SELECT MAX(used) + 1 FROM provider_keys) WHERE id = ?`, id);
  }

  /**
   * Whether `e` blames the key, so another may answer. Rests it, unless a call alongside already rests it for longer. One
   * that only lacks the call's model sits out that model's calls for as long instead.
   */
  #blame(id: number, model: string, e: unknown): boolean {
    const why = faultOf(e);
    if (!why) return false;
    const until = restUntil(why, plain(e).retryAfter, Date.now());
    if (modelFault(...failure(e))) {
      // Apps name the models, so it never grows past this.
      if (this.#lacks.size >= 1000) this.#lacks.clear();
      this.#lacks.set(`${id} ${model}`, until);
      return true;
    }
    this.#sql.exec(`UPDATE provider_keys SET rest = ?, rest_until = ? WHERE id = ? AND rest_until < ?`, why, until, id, until);
    return true;
  }

  /** Whether one of the provider's keys rests because it was limited, and may have `model`. */
  #limited(provider: Provider, model: string): boolean {
    const now = Date.now();
    return this.#sql
      .exec(`SELECT id FROM provider_keys WHERE provider = ? AND rest = 'limited' AND rest_until > ?`, provider, now)
      .toArray()
      .some((r) => (this.#lacks.get(`${r.id} ${model}`) ?? 0) <= now);
  }

  #model(provider: Provider, model: string, apiKey: string, fetch: typeof globalThis.fetch) {
    if (provider === "anthropic") return createAnthropic({ apiKey, fetch })(model);
    if (provider === "openai") return makesPictures(provider, model) ? openaiPictures(createOpenAI({ apiKey, fetch }).image(model)) : createOpenAI({ apiKey, fetch })(model);
    return createGoogleGenerativeAI({ apiKey, fetch })(model);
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
    const { asked: other } = picked;
    if (other && !request.headers.get(ALLOWED)?.split(",").includes(picked.provider)) {
      const { name } = PROVIDERS[picked.provider];
      const message = isProvider(other)
        ? `AI Gateway has no ${PROVIDERS[other].name} key. The user can add one there, or let this app use ${name} instead in Alto.`
        : `AI Gateway doesn't work with ${other}. The user can let this app use ${name} instead in Alto.`;
      return Response.json({ error: { message, type: "invalid_request_error", code: "other-provider", asked: other } }, { status: 403, headers: { "cache-control": "no-store" } });
    }
    options.maxOutputTokens = answerTokens(options);
    if (picked.provider === "anthropic") {
      keepThinking(options, picked.model);
      withRefusalFallback(options, picked.model);
    } else if (!makesPictures(picked.provider, picked.model)) delete options.providerOptions;
    else if (picked.provider === "google") options.providerOptions = googlePicture(options.providerOptions);
    // Requests the current try has sent. Google's SDK sends more to finish a long answer: past the first, some of the
    // answer is made and billed, so another key doesn't start it over.
    let sent = 0;
    // Whether the provider took the current try.
    let taken = false;
    const modelWith = (key: string) =>
      this.#model(picked.provider, picked.model, key, async (...args) => {
        sent++;
        const res = await fetch(...args);
        taken ||= res.ok;
        return res;
      });
    const opts = { ...options, abortSignal: request.signal } as Parameters<ReturnType<typeof modelWith>["doStream"]>[0];
    const name = PROVIDERS[picked.provider].name;
    const streaming = request.headers.get("ai-language-model-streaming") === "true";
    // The keys tried, which no answer may repeat.
    const tried: string[] = [];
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
      // Each try ends where the answer starts (doGenerate's whole answer, a stream's first part of it), so a key that
      // fails hands the call to the next before anything reaches the app.
      const answer = await withKeys({
        next: (ids) => this.#nextKey(picked.provider, picked.model, ids, tried),
        call: async ({ id, key, restUntil: rested, from }) => {
          tried.push(key);
          sent = 0;
          taken = false;
          const model = modelWith(key);
          const start = async () => {
            const reader = (await model.doStream(opts)).stream.getReader();
            return { kind: "stream" as const, id, reader, read: await untilAnswer(reader, faultOf) };
          };
          const answer = streaming ? await start() : { kind: "generated" as const, generated: await model.doGenerate(opts) };
          // It works again: its rest ends, unless a call alongside has rested it anew.
          if (rested) this.#sql.exec(`UPDATE provider_keys SET rest = NULL, rest_until = 0 WHERE id = ? AND rest_until = ?`, id, rested);
          this.#lacks.delete(`${id} ${picked.model}`);
          this.#stayOn(picked.provider, id, from);
          return answer;
        },
        blame: ({ id }, e) => this.#blame(id, picked.model, e) && sent <= 1,
        signal: request.signal,
      });
      if (answer.kind === "generated") {
        const { content, finishReason, usage, providerMetadata, warnings } = answer.generated;
        meter.part({ type: "finish", usage, providerMetadata });
        count();
        const answered = hide(JSON.stringify({ content, finishReason, usage, providerMetadata, warnings }), tried);
        return new Response(answered, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
      }
      const { id, reader, read } = answer;
      const blame = (e: unknown) => this.#blame(id, picked.model, e);
      const enc = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          for (;;) {
            let next: ReadableStreamReadResult<{ type: string; error?: unknown; usage?: unknown }>;
            try {
              const value = read.shift();
              next = value ? { done: false, value } : await reader.read();
            } catch (e) {
              count();
              controller.error(new Error(plain(e, tried).message));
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
            // Too late for another key, but later calls leave this one alone.
            if (part.type === "error") blame(part.error);
            const out = part.type === "error" ? { type: "error", error: plain(part.error, tried).message } : part;
            controller.enqueue(enc.encode(`data: ${hide(JSON.stringify(out), tried)}\n\n`));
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
      const fault = faultOf(e);
      // Stopped after it went out, cut off, or limited partway: the provider may have billed it.
      if ((request.signal.aborted && sent) || sent > 1 || (taken && !fault)) count();
      const { message, status } = plain(e, tried);
      // A limited key may answer soon, whatever the others said.
      if (fault === "refused" && this.#limited(picked.provider, picked.model)) return gatewayError(429, "rate_limit_exceeded", `${name} limited or refused the keys saved in AI Gateway. Try again later.`);
      if (modelFault(...failure(e))) return gatewayError(400, "invalid_request_error", message);
      if (fault === "refused")
        return gatewayError(403, "invalid_request_error", tried.length > 1 ? `${name} refused every key saved in AI Gateway.` : `${name} refused the key saved in AI Gateway.`, "bad-key");
      // A limit inside an accepted answer (200) has no message of its own: the SDK only says it couldn't read it.
      if (fault === "limited") return gatewayError(429, "rate_limit_exceeded", status === 200 ? `${name} limited the call. Try again later.` : message);
      if (status === 400 || status === 404) return gatewayError(400, "invalid_request_error", message);
      return gatewayError(502, "internal_server_error", message);
    }
  }
}
