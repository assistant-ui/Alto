import type { CloudExports } from "../../platform/rpc";
import { appRunner, didBatch, forAccount, storageDid } from "../../identity/did/did-alias";
import { parseDid } from "../../../../packages/app-bundle/src/swbn/identity";
import { parseLiveWorkerId } from "../../../../packages/protocol/src/live-workers";
import { BodyTooBig, objectBody, readRequestCapped } from "../../platform/bodies";
import { aiKeysSecret } from "../../ai-keys";
import { membersOnly, parseConnectionPolicy, type CustomInput } from "./account";
import { CUSTOM_ID, MAX_BLOB, jsonAnswer, type ConnectionPolicy, type CustomSummary, type RefusalCode, type Refused } from "./connections";
import { providerOf } from "./providers";
import { parseConnections } from "../../../../packages/app-bundle/src/swbn/manifest";
import { decidedAt, decidedBy } from "../../decided";
import { NO_STORE, fail, json } from "../../answers";
import { SESSION_APP } from "../../agents/sessions/protocol";
import { type Env, LIMITS, shellOrigins } from "../../platform/config";
import { log } from "../../platform/log";

/**
 * How each refusal answers (workers/cloud/integrations/connections/connections.ts): what the shell tells the person, or the app. Only
 * "unavailable" may work when asked again: the shell reads any 5xx but 501 and 507 as no answer (src/platform/cloud/refusal.ts).
 */
const REFUSAL_STATUS: Record<RefusalCode, number> = {
  "bad-request": 400,
  "not-configured": 501,
  "not-connected": 403,
  "not-declared": 403,
  ask: 403,
  denied: 403,
  scope: 403,
  reconnect: 403,
  approve: 403,
  "too-large": 413,
  unavailable: 502,
  "no-caller": 403,
  "not-found": 404,
  host: 403,
};

/**
 * The person's connections, for the shell. The credentials never leave the user's
 * ConnectionsAccount.
 *
 * - GET /connections: each provider (configured?, who it's connected as, each app's decision) and the custom ones.
 * - A provider's, for Settings: POST /connections/<provider>/connect { account? } (its sign-in URL; account is the
 *   handle to sign in as, where a provider needs one) and { code, state, iss? } (finish it), DELETE
 *   /connections/<provider> (disconnect), PUT /connections/<provider>/apps (decisions by DID).
 * - Custom ones, for Alto's own Add connection dialog: POST /connections/custom/probe { app, liveWorker?, url } (does the server sign
 *   people in itself?), POST /connections/custom { app, liveWorker?, url, label?, key? } (with the key the person
 *   typed there, or none), POST /connections/custom/oauth { app, liveWorker?, url, label? } (the server's sign-in
 *   URL; { renew: <id> } for a new sign-in in the old one's place), { code, state, iss? } (finish it) and { cancel: <state> } (end it unfinished), DELETE /connections/custom/<id> (remove; with ?app= only that app's).
 * - An app frame's calls, which the shell relays with what the app's signed manifest declares: POST
 *   /connections/call { app, declared, id, request } (a blob's: a form, callBody) and POST /connections/list { app, declared }.
 * - POST /connections/atproto/sets { scopes }: each permission set among them, taken apart, for a prompt and Settings.
 */
export async function connectionsRoute(request: Request, path: string, user: string, env: Env, exports: CloudExports): Promise<Response> {
  const account = exports.GithubAccount.getByName(user);
  const body = () => objectBody(request, 2 * 1024 * 1024);
  /**
   * An app's call: JSON, or for a blob (an Atmosphere account's uploadBlob) a form of the same JSON ("call", its request
   * without a body) and the bytes ("body"), MAX_BLOB at most.
   */
  const callBody = async (): Promise<Record<string, unknown>> => {
    if (!(request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) return body();
    const raw = await readRequestCapped(request, MAX_BLOB + 64 * 1024);
    if (!raw) throw new BodyTooBig();
    const form = await new Response(raw, { headers: { "content-type": request.headers.get("content-type")! } }).formData();
    const meta: unknown = JSON.parse(String(form.get("call") ?? ""));
    const bytes = form.get("body");
    if (!meta || typeof meta !== "object" || Array.isArray(meta) || typeof bytes === "string" || !bytes) throw new SyntaxError("Send the call and its bytes.");
    const m = meta as Record<string, unknown>;
    return { ...m, request: { ...(m.request as object), body: await bytes.arrayBuffer() } };
  };
  const refused = (r: Refused) => fail(r.refused, r.message, REFUSAL_STATUS[r.refused] ?? 403);
  // A provider's sign-in and a custom server's both send the browser back to the page that asked: one of the shell's
  // own origins (the dashboard forwards the request at its own URL, and only writes from that origin).
  const origin = new URL(request.url).origin;
  const fromShell = () => shellOrigins(env).includes(origin);
  const batch = didBatch(exports);
  // A file of `app` in the cloud, named by the DID its data is kept under (did-alias.ts), which its runner checks calls by.
  const runnerOf = async (app: string, liveWorker: string) => {
    const ref = parseLiveWorkerId(liveWorker);
    if (!ref || ref.host !== "cloud") return undefined;
    const kept = await batch.storageDid(app);
    return { ref, app: kept, stub: appRunner(exports, kept, { className: ref.name, name: ref.key }) };
  };
  /** What a custom connection is added for, as the shell names it: the app, and one of its files the person may write to. */
  const customInput = async (b: Record<string, unknown>): Promise<CustomInput | Response> => {
    const { app, liveWorker, url, label } = b;
    // A connection for the person's agent sessions (agent-session.ts): bound to their account, opened per session.
    if (app === SESSION_APP) {
      if (liveWorker !== undefined || typeof url !== "string") return fail("bad-request", "Send { app, url } for your agent sessions.", 400);
      return { app, url, ...(typeof label === "string" ? { label } : {}) };
    }
    if (typeof app !== "string" || !parseDid(app)) return fail("bad-did", "Name the app by its DID.", 400);
    if (typeof url !== "string") return fail("bad-request", "Send { app, url }.", 400);
    if (liveWorker !== undefined) {
      const file = typeof liveWorker === "string" ? await runnerOf(app, liveWorker) : undefined;
      if (!file) return fail("bad-request", "liveWorker is the id of one of the app's files in the Alto cloud.", 400);
      const no = await file.stub.platformConnectionRefusal({ app: file.app, className: file.ref.name, user });
      if (no) return fail(no.error, no.message, 403);
    }
    return { app: await batch.storageDid(app), url, ...(typeof liveWorker === "string" ? { liveWorker } : {}), ...(typeof label === "string" ? { label } : {}) };
  };
  /** A custom or shared connection, its app named by its newest DID. */
  const newest = async <T extends { app: string }>(c: T): Promise<T> => ({ ...c, app: await batch.publicDid(c.app) });
  /** The connection, added: the file it is for keeps its id (AppRunner platformConnectionBind), or it is taken back. */
  const added = async (c: CustomSummary | Refused, via: string): Promise<Response> => {
    if ("refused" in c) return refused(c);
    if (c.liveWorker) {
      const file = (await runnerOf(c.app, c.liveWorker))!;
      const bound = await file.stub.platformConnectionBind({ app: file.app, className: file.ref.name, user, id: c.id, label: c.label, url: c.url });
      if ("error" in bound) {
        await account.removeCustom(c.id);
        return fail(bound.error, bound.message, 403);
      }
    }
    log("connection-added", { app: c.app, via });
    return json({ id: c.id, label: c.label });
  };
  try {
    if (path === "/connections" && request.method === "GET") {
      const s = await account.summary();
      // Uses name only the file's members now; who left is a count (membersOnly).
      const custom = await Promise.all(
        s.custom.map(async (c) => {
          const file = c.uses && c.liveWorker ? await runnerOf(c.app, c.liveWorker) : undefined;
          if (!c.uses) return c;
          const members: string[] | null | undefined = file ? await file.stub.platformMemberIds({ app: file.app, className: file.ref.name }).catch(() => undefined) : undefined;
          return membersOnly(c, members ?? undefined);
        }),
      );
      // What the person allowed each app, and the app each custom one is for, are kept under the DID the app's data is
      // (did-alias.ts), as its files name it when they call.
      const providers = Object.fromEntries(await Promise.all(Object.entries(s.providers).map(async ([id, p]) => [id, { ...p, apps: await batch.forDevices(p.apps) }] as const)));
      return json({ providers, custom: await Promise.all(custom.map(newest)), shared: await Promise.all(s.shared.map(newest)) });
    }
    if (path === "/connections/call" && request.method === "POST") {
      const { app, declared, id, request: call } = await callBody();
      if (typeof app !== "string" || !parseDid(app)) return fail("bad-did", "Name the app by its DID.", 400);
      const provider = typeof id === "string" ? providerOf(id) : undefined;
      const r = await account.call({ app: await storageDid(exports, app), declared: parseConnections(declared) }, id, call, true);
      const said = (what: { status: number } | { refused: RefusalCode }) => log("connection", { app, provider: provider?.id ?? "custom", via: "shell", ...what });
      if ("refused" in r) {
        said({ refused: r.refused });
        return refused(r);
      }
      said({ status: r.ok.status });
      return new Response(jsonAnswer(r.ok, provider?.refusals, (code) => said({ refused: code })), { headers: { "Content-Type": "application/json", ...NO_STORE } });
    }
    if (path === "/connections/atproto/sets" && request.method === "POST") {
      // The permission sets an app's prompt and Settings name, taken apart: they're public, and the same for everyone.
      const r = await account.atprotoSets((await body()).scopes);
      return "refused" in r ? refused(r) : json(r);
    }
    if (path === "/connections/list" && request.method === "POST") {
      const { app, declared } = await body();
      if (typeof app !== "string" || !parseDid(app)) return fail("bad-did", "Name the app by its DID.", 400);
      return json({ connections: await account.list({ app: await storageDid(exports, app), declared: parseConnections(declared) }) });
    }
    if (path === "/connections/custom/probe" && request.method === "POST") {
      // The same checks as adding, first: the dialog opens only for a connection this person may add.
      const input = await customInput(await body());
      if (input instanceof Response) return input;
      const r = await account.probeCustom(input.url);
      return "refused" in r ? refused(r) : json(r);
    }
    if (path === "/connections/custom" && request.method === "POST") {
      const b = await body();
      const input = await customInput(b);
      if (input instanceof Response) return input;
      if (b.key !== undefined && typeof b.key !== "string") return fail("bad-request", "key is a string.", 400);
      return added(await account.addCustom(user, input, b.key as string | undefined), "key");
    }
    if (path === "/connections/custom/oauth" && request.method === "POST") {
      const b = await body();
      if (b.cancel !== undefined) {
        if (typeof b.cancel !== "string" || b.cancel.length > 128) return fail("bad-request", "Send { cancel: the sign-in's state }.", 400);
        return json({ cancelled: await account.cancelCustom(b.cancel) });
      }
      if (b.code === undefined && b.state === undefined) {
        if (!fromShell()) return fail("bad-origin", "Add connections from Alto's own page.", 403);
        // Signing in again, for a connection of the person's agent sessions.
        if (b.renew !== undefined) {
          if (typeof b.renew !== "string" || !CUSTOM_ID.test(b.renew)) return fail("not-found", "No such connection.", 404);
          const r = await account.renewCustom(user, b.renew, SESSION_APP, `${origin}/settings/connections`);
          return "refused" in r ? refused(r) : json(r);
        }
        const input = await customInput(b);
        if (input instanceof Response) return input;
        const r = await account.startCustom(user, input, `${origin}/settings/connections`, typeof b.signIn === "string" ? b.signIn.slice(0, 253) : undefined);
        return "refused" in r ? refused(r) : json(r);
      }
      const { code, state, iss } = b;
      if (typeof code !== "string" || typeof state !== "string" || code.length > 4096 || state.length > 128) return fail("bad-request", "Send { code, state }.", 400);
      return added(await account.finishCustom(user, code, state, typeof iss === "string" ? iss.slice(0, 2048) : undefined), "oauth");
    }
    const custom = /^\/connections\/custom\/([^/]+)$/.exec(path);
    if (custom && request.method === "DELETE") {
      const id = custom[1]!;
      const app = new URL(request.url).searchParams.get("app") ?? undefined;
      if (!CUSTOM_ID.test(id)) return fail("not-found", "No such connection.", 404);
      const gone: { removed: boolean; app?: string; liveWorker?: string } = await account.removeCustom(id, app === undefined ? undefined : await storageDid(exports, app));
      if (gone.removed && gone.app && gone.liveWorker) (await runnerOf(gone.app, gone.liveWorker))?.stub.platformConnectionUnbind({ id, user }).catch(() => {});
      if (gone.removed) log("connection-removed", { app: gone.app });
      if (gone.removed || app !== undefined) return json({ removed: gone.removed });
      // Not theirs: one somebody else added for a file of theirs, which its owner takes off the file (Settings).
      const shared = (await account.summary()).shared.find((c) => c.id === id);
      if (!shared) return json({ removed: false });
      const off: { removed: boolean } = (await (await runnerOf(shared.app, shared.liveWorker))?.stub.platformConnectionUnbind({ id, user })) ?? { removed: false };
      // The file is gone, or no longer lists it: nothing left to show.
      if (!off.removed) await account.forgetShared(id);
      else log("connection-removed", { app: shared.app, via: "owner" });
      return json({ removed: true });
    }
    const m = /^\/connections\/([a-z][a-z0-9-]{0,31})(\/connect|\/apps)?$/.exec(path);
    const provider = m ? providerOf(m[1]!) : undefined;
    if (!provider) return fail("not-found", "Not found", 404);
    if (!m![2] && request.method === "DELETE") {
      const revokeFailed = await account.disconnect(provider.id);
      log("connection-disconnected", { provider: provider.id, ...(revokeFailed && { revokeFailed }) });
      // The page hears that the provider didn't confirm, never why.
      return json(revokeFailed ? { unconfirmed: true } : {});
    }
    if (m![2] === "/connect" && request.method === "POST") {
      if (!aiKeysSecret(env)) return fail("unavailable", `This cloud can't keep ${provider.label} sign-ins yet.`, 501);
      const { code, state, iss, account: as } = await body();
      if (code === undefined && state === undefined) {
        if (!fromShell()) return fail("bad-origin", `Connect ${provider.label} from Alto's own page.`, 403);
        const r = await account.startConnect(user, provider.id, `${origin}/settings/${provider.id}`, typeof as === "string" ? as.slice(0, 600) : undefined);
        return "refused" in r ? refused(r) : json(r);
      }
      if (typeof code !== "string" || typeof state !== "string" || code.length > 512 || state.length > 128) return fail("bad-request", "Send { code, state }.", 400);
      const r = await account.finishConnect(user, provider.id, code, state, typeof iss === "string" ? iss.slice(0, 2048) : undefined);
      if ("refused" in r) return refused(r);
      log("connection-connected", { provider: provider.id });
      return json(r);
    }
    if (m![2] === "/apps" && request.method === "PUT") {
      const raw = await body();
      const patch: Record<string, ConnectionPolicy | null> = {};
      for (const [did, v] of Object.entries(raw)) {
        const p = parseConnectionPolicy(v);
        if (!parseDid(did) || p === undefined) return fail("bad-policy", `Not a policy for ${did.slice(0, 80)}.`, 400);
        patch[did] = p;
      }
      if (Object.keys(patch).length > LIMITS.appsPerUser) return fail("bad-policy", "Too many apps at once.", 400);
      const { kept, answer } = await forAccount(exports, patch);
      return json({ ok: true, decided: answer(await account.setPolicies(user, provider.id, kept, decidedAt(request), decidedBy(request))) });
    }
  } catch (e) {
    if (e instanceof BodyTooBig) return fail("too-big", path === "/connections/call" ? `Send JSON under 2 MB, or a blob of ${MAX_BLOB >> 20} MB at most.` : "Send JSON, under 2 MB.", 413);
    if (e instanceof SyntaxError) return fail("bad-request", "Send a JSON object.", 400);
    throw e;
  }
  return fail("not-found", "Not found", 404);
}
