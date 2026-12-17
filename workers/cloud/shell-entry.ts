// ShellEntry: the Worker entrypoint the shell (the dashboard) calls: the cloud's API for the person signed in there.
// Moved out of worker.ts as it was.
import { WorkerEntrypoint } from "cloudflare:workers";
import { BUNDLE_HASH } from "../dashboard/src/lib/swbn/integrity";
import { MEMBERS_ONLY, NotAMember, SignInUnavailable, accountsAuth, sharedVerify, membershipOf } from "./auth";
import { labelForId, labelForUrl, parseDid } from "../dashboard/src/lib/swbn/identity";
import type { Upload } from "../dashboard/store-uploads";
import { BUNDLE_PART_BYTES, MAX_PARTS_BUNDLE_BYTES, type Deployed } from "./deploy";
import { MAX_HEAD } from "../dashboard/src/lib/swbn/range";
import { normalizeAppUrl } from "../dashboard/src/lib/remote";
import { bundleUrl } from "../dashboard/src/lib/bundle-url";
import { API_PREFIX, cliUrlApp, isPlatformHost, instanceName, parseTarget } from "./routing";
import { DBCR_FLOW_HEADER, backToShell, callbackPage, dbcrRoute, flowCookie, parseFileRef, shellReturn } from "./oauth-signin";
import { parseLiveWorkerId, type Role } from "../dashboard/src/lib/live-workers/model";
import { oauthRoute } from "./oauth-routes";
import { accountsMembership } from "./accounts-membership";
import { liveFileRoute } from "./livefile";
import { relayRoute } from "./relay";
import { cutAnswer, isDropped, toRunner } from "./runner-reset";
import { leaving, readRequestCapped } from "./bodies";
import { modelCall } from "./ai";
import { MAX_AI_REQUEST } from "../dashboard/src/lib/ai-call";
import { parsePolicy } from "./ai-account";
import { aiByRole, pickHolder } from "./roles";
import { mintCall, mintDeploy, mintPublic, mintSign, mintSignParts, mintSignSecrets } from "./mint";
import { MAX_DEPLOY_BYTES, MintError, parseMintPath } from "./mint-core";
import { isAiKey } from "./ai-keys";
import { membersOnly, parseConnectionPolicy, type CustomInput } from "./connections-account";
import { CUSTOM_ID, type ConnectionPolicy, type ConnectionResult, type ConnectionsSummary, type CustomSummary, type RefusalCode } from "./connections";
import { providerOf } from "./providers";
import { parseConnections } from "../dashboard/src/lib/swbn/manifest";
import { type AppPolicy } from "../dashboard/src/lib/ai-spend";
import { MAX_UPLOAD_BYTES, SECRETS_TOO_BIG } from "./secrets";
import { fromBase64 } from "../dashboard/src/lib/swbn/keys";
import { ROOT, type DriveFile } from "./drive";
import { cleanHandle } from "../dashboard/src/lib/handles";
import { addressPath } from "../dashboard/src/lib/address";
import { MAX_REPORTS, MAX_REPORTS_BYTES, SHELL_APP, isReportApp, readErrorReports, urlAppReportId } from "../dashboard/src/lib/error-reports";
import { MAX_PERF, MAX_PERF_BYTES, readPerfReports, reportVersion } from "../dashboard/src/lib/perf-reports";
import { TOKEN_LIFETIME_S, importSigningKey, mintAppToken, type SigningKey } from "./token";
import { closeBroker, cloudDbatStore, mintFor, openBroker, type MintResult, type Requester } from "./dbat";
import { fail, json } from "./answers";
import { agentsRoute } from "./agent-sessions-routes";
import { SESSION_APP } from "./agent-sessions";
import { deviceSummary, parseDevice, parsePushPolicy, pushDeviceId, pushEndpoint, vapidKey, type PushDevice, type PushDeviceSummary, type PushPolicy, type PushSummary } from "./push";
import type { AppStore } from "./app-store";
import { STORE_CATALOG } from "./names";
import { Drive, type DriveOp, type Env, LIMITS, type Profile, aiBudget, aiGrant, bundleKey, getPublicWith, jsonBody, log, platformKeys, safeDecode, shellOrigins, storeOrigins } from "./worker";

class BodyTooBig extends Error {}

/** A JSON object body of at most `max` bytes: throws BodyTooBig past it, SyntaxError for anything not an object. */
async function objectBody(request: Request, max: number): Promise<Record<string, unknown>> {
  const raw = await readRequestCapped(request, max);
  if (!raw) throw new BodyTooBig();
  const v: unknown = JSON.parse(new TextDecoder().decode(raw));
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new SyntaxError("Not a JSON object.");
  return v as Record<string, unknown>;
}

/**
 * Whether `app` names an app the shell's AI serves: by its DID, or, an app opened from a URL, by its
 * normalized URL, the identity its grant and limit are kept under on the device too. Such an app has no cloud backend,
 * so only the shell's own calls name it.
 */
function aiApp(app: string): boolean {
  return !!parseDid(app) || normalizeAppUrl(app) === app;
}

/** How each refusal answers (workers/cloud/connections.ts): what the shell tells the person, or the app. */
const REFUSAL_STATUS: Record<RefusalCode, number> = {
  "bad-request": 400,
  "not-configured": 503,
  "not-connected": 403,
  "not-declared": 403,
  ask: 403,
  denied: 403,
  scope: 403,
  reconnect: 403,
  "too-large": 502,
  unavailable: 502,
  "no-caller": 403,
  "not-found": 404,
  host: 403,
};

/** A path segment's DID, or undefined when it isn't one (a broken escape included: a 400, not a throw). */
function didIn(segment: string): string | undefined {
  const did = safeDecode(segment);
  return parseDid(did) ? did : undefined;
}

let verifyShared: ReturnType<typeof sharedVerify> | undefined;

/** Each person's membership as this isolate last kept it in the Directory (#person): it is written only when it changes. */
const membershipSeen = new Map<string, string>();

/** The few ops on a person's Drive, from a page's or a CLI's JSON; undefined for anything else. */
function driveOp(body: Record<string, unknown> | null): DriveOp | undefined {
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  const op = str(body?.op);
  const app = str(body?.app);
  const id = str(body?.id);
  if ((op === "rename" || op === "move") && app && parseDid(app) && id) {
    // `from`: the name the person was shown; the change is refused when the file is called something else now.
    const from = str(body!.from);
    if (op === "rename") return { op, app, id, name: body!.name, ...(body!.auto === true ? { auto: true } : {}), ...(from !== undefined ? { from } : {}) };
    return { op, app, id, folder: str(body!.folder) ?? ROOT, ...(from !== undefined ? { from } : {}) };
  }
  if (op === "mkdir") return { op, name: body!.name, parent: str(body!.parent) ?? ROOT };
  if (op === "folder" && id) return { op, id, ...(body!.name !== undefined ? { name: body!.name } : {}), ...(str(body!.parent) !== undefined ? { parent: str(body!.parent) } : {}) };
  if (op === "rmdir" && id) return { op, id };
  return undefined;
}

/**
 * Settings' AI (the user's own): GET /ai (key saved?, each app's policy and
 * spend today), PUT|DELETE /ai/key, PUT /ai/apps (policies by app), GET
 * /ai/refused (an app server's call refused since a time), and POST
 * /ai/call, the shell's own model calls for an app.
 */
/** The oldest a queued grant change may say it is: one older counts as this old. */
const DECIDED_AGE_MAX_MS = 30 * 24 * 3600_000;

/**
 * When the person made the grant change a PUT …/apps carries, on the cloud's clock: the latest decision wins (AiAccount
 * setPolicies). The device sends when it was made (?at=) and its clock as it sends (?now=), both on its own clock, so
 * only their difference counts, its age, and a device's clock that runs ahead or behind changes nothing. The age is
 * held to 0..DECIDED_AGE_MAX_MS. One with neither (an older page) is now.
 */
export function decidedAt(request: Request, now = Date.now()): number {
  const q = new URL(request.url).searchParams;
  const at = Number(q.get("at"));
  const sent = Number(q.get("now"));
  if (!Number.isSafeInteger(at) || !Number.isSafeInteger(sent) || at <= 0 || sent <= 0) return now;
  return now - Math.min(Math.max(sent - at, 0), DECIDED_AGE_MAX_MS);
}

/** An Inbox still on the code before pushes, for minutes after a deploy (or after a revert): it has no push methods yet. */
const oldInbox = (e: unknown) => e instanceof Error && /does not implement the method "(pushApps|setPushApps|addDevice|removeDevices|devices)"/.test(e.message);

/**
 * Web push (workers/cloud/push.ts), for the shell (workers/dashboard/src/lib/push.ts): GET /push, the key it subscribes
 * with and each app's notifications grant; PUT /push/apps { [did]: { allowed, name } | null }, from its grant outbox,
 * taken only over an earlier decision (decidedAt) and answering the one that stands; PUT /push/devices, a device's
 * subscription as PushSubscription.toJSON() gives it, with its browser's userAgent for its label; DELETE /push/devices
 * { endpoint }, a device turned off or signed out of. GET /push/devices lists the person's devices by id (pushDeviceId),
 * with when each was turned on and its label, never an endpoint or a key; DELETE /push/devices/<id> removes one from
 * another device, a lost or stolen one, so it gets no more pushes. An Inbox on older code answers no key and no grants,
 * and refuses anything else for now (503), which the shell sends again.
 */
export async function pushRoute(request: Request, path: string, user: string, env: Env, exports: any): Promise<Response> {
  const inbox = exports.Inbox.getByName(user);
  try {
    if (path === "/push" && request.method === "GET") {
      // A bad key is the cloud's to fix: the grants still read, and the shell offers no device.
      const key = await vapidKey(env.APPOS_VAPID_KEY)?.catch(() => {
        log("push-error", { code: "bad-vapid-key" });
        return undefined;
      });
      return json({ key: key?.publicKey ?? null, apps: await inbox.pushApps() } satisfies PushSummary);
    }
    if (path === "/push/apps" && request.method === "PUT") {
      const body = (await jsonBody(request)) as Record<string, unknown> | null;
      if (!body || typeof body !== "object" || Array.isArray(body)) return fail("bad-request", "Send { [did]: { allowed, name } | null }.", 400);
      const patch: Record<string, PushPolicy | null> = {};
      for (const [did, v] of Object.entries(body)) {
        const policy = parsePushPolicy(v);
        if (!parseDid(did) || policy === undefined) return fail("bad-request", "Send { allowed, name } or null for each app's DID.", 400);
        patch[did] = policy;
      }
      if (Object.keys(patch).length > LIMITS.appsPerUser) return fail("bad-request", "Too many apps at once.", 400);
      return json({ ok: true, decided: await inbox.setPushApps(patch, decidedAt(request)) });
    }
    if (path === "/push/devices" && request.method === "PUT") {
      const device = parseDevice(await jsonBody(request), Date.now());
      if (!device) return fail("bad-request", "Send this device's push subscription ({ endpoint, keys: { p256dh, auth } }) from a browser's push service.", 400);
      await inbox.addDevice(device);
      return json({ ok: true });
    }
    if (path === "/push/devices" && request.method === "DELETE") {
      const endpoint = pushEndpoint(((await jsonBody(request)) as { endpoint?: unknown } | null)?.endpoint);
      if (!endpoint) return fail("bad-request", "Send { endpoint }: the device's push subscription.", 400);
      await inbox.removeDevices([endpoint]);
      return json({ ok: true });
    }
    if (path === "/push/devices" && request.method === "GET") {
      const devices: PushDevice[] = await inbox.devices();
      return json({ devices: await Promise.all(devices.map(deviceSummary)) } satisfies { devices: PushDeviceSummary[] });
    }
    const one = /^\/push\/devices\/([\w-]{16})$/.exec(path);
    if (one && request.method === "DELETE") {
      // Only this person's Inbox is looked in: an id of anyone else's device removes nothing.
      const devices: PushDevice[] = await inbox.devices();
      const ids = await Promise.all(devices.map((d) => pushDeviceId(d.endpoint)));
      const endpoints = devices.filter((_, i) => ids[i] === one[1]).map((d) => d.endpoint);
      if (endpoints.length) await inbox.removeDevices(endpoints);
      return json({ ok: true });
    }
  } catch (e) {
    if (!oldInbox(e)) throw e;
    log("push-inbox-old", {});
    if (path === "/push" && request.method === "GET") return json({ key: null, apps: {} } satisfies PushSummary);
    return fail("unavailable", "Notifications are being updated. Try again in a minute.", 503);
  }
  return fail("not-found", "Not found", 404);
}

async function aiRoute(request: Request, path: string, user: string, env: Env, exports: any, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  const account = exports.AiAccount.getByName(user);
  const body = () => objectBody(request, MAX_AI_REQUEST);
  try {
    if (path === "/ai" && request.method === "GET") return json(await account.summary());
    if (path === "/ai/refused" && request.method === "GET") {
      const url = new URL(request.url);
      const app = url.searchParams.get("app") ?? "";
      const since = Number(url.searchParams.get("since"));
      // Only an app server's calls are refused here, and an app from a URL has none (aiApp).
      if (!parseDid(app) || !Number.isFinite(since)) return fail("bad-request", "Name the app and a time.", 400);
      return json({ refused: await account.refusedSince(app, since) });
    }
    if (path === "/ai/key" && request.method === "PUT") {
      const { key } = await body();
      if (!isAiKey(key)) return fail("bad-key", "That doesn't look like an Anthropic API key (sk-ant-…).", 400);
      if (!env.APPOS_AI_KEYS_SECRET) return fail("unavailable", "This cloud can't store AI keys yet.", 503);
      const saved = await account.setKey(user, key);
      log("ai-key-saved", {});
      return json(saved);
    }
    if (path === "/ai/key" && request.method === "DELETE") {
      await account.clearKey();
      return json({ ok: true });
    }
    if (path === "/ai/apps" && request.method === "PUT") {
      const raw = await body();
      const patch: Record<string, AppPolicy | null> = {};
      for (const [did, v] of Object.entries(raw)) {
        const p = parsePolicy(v);
        if (!aiApp(did) || p === undefined) return fail("bad-policy", `Not a policy for ${did.slice(0, 80)}.`, 400);
        patch[did] = p;
      }
      if (Object.keys(patch).length > LIMITS.appsPerUser) return fail("bad-policy", "Too many apps at once.", 400);
      return json({ ok: true, decided: await account.setPolicies(user, patch, decidedAt(request)) });
    }
    if (path === "/ai/call" && request.method === "POST") {
      const { app, model, options } = await body();
      if (typeof app !== "string" || !aiApp(app)) return fail("bad-did", "Name the app by its DID, or its URL for an app from a URL.", 400);
      // The person's AI gateway app, when one holds the role (roles.ts): the call as the gateway protocol carries it.
      const byRole = await aiByRole(
        exports,
        user,
        app,
        {
          modelId: typeof model === "string" ? (model.includes("/") ? model : `anthropic/${model}`) : null,
          streaming: true,
          body: new TextEncoder().encode(JSON.stringify(options ?? {})),
          signal: request.signal,
        },
        aiGrant(exports, user, app),
      );
      if (byRole) return byRole;
      const res = await modelCall(
        { modelId: typeof model === "string" ? `anthropic/${model}` : null, streaming: true, options, signal: request.signal },
        aiBudget(exports, user, app, waitUntil),
      );
      // An app from a URL by its origin and label, as error reports name it: never the URL's path.
      log("ai", { app: parseDid(app) ? app : urlAppReportId(app, await labelForUrl(app)), status: res.status, model, via: "shell" });
      return res;
    }
  } catch (e) {
    if (e instanceof BodyTooBig) return fail("too-big", "Send JSON, under 4 MB.", 413);
    if (e instanceof SyntaxError) return fail("bad-request", "Send a JSON object.", 400);
    throw e;
  }
  return fail("not-found", "Not found", 404);
}

/**
 * The person's OS roles (workers/cloud/roles.ts), for Settings alone: GET /roles (each role's holder), PUT /roles
 * { role, app } (app null: appOS's own). No app reaches these: an app's origin has no path to ShellEntry, so a role
 * changes only in Settings. PUT /roles/dev-mode, from a shell built before developer mode was removed, changes nothing
 * and answers the roles; remove it once those shells are gone.
 */
async function rolesRoute(request: Request, path: string, user: string, exports: any): Promise<Response> {
  const workspace = exports.Workspace.getByName(user);
  if (path === "/roles" && request.method === "GET") return json(await workspace.roles());
  if (request.method !== "PUT" || (path !== "/roles" && path !== "/roles/dev-mode")) return fail("not-found", "Not found", 404);
  let body: Record<string, unknown>;
  try {
    body = await objectBody(request, 4096);
  } catch {
    return fail("bad-request", "Send a JSON object.", 400);
  }
  if (path === "/roles/dev-mode") return json(await workspace.roles());
  const r = await pickHolder(exports, user, body.role, body.app ?? null);
  if (r instanceof Response) return r;
  log("role-set", { role: body.role, app: body.app ?? null });
  return json(r);
}

/**
 * The person's connections (apps/examples/gallery/docs/01-spec/10-connections.md), for the shell. The credentials never leave the user's
 * ConnectionsAccount.
 *
 * - GET /connections: each provider (configured?, who it's connected as, each app's decision) and the custom ones.
 * - A provider's, for Settings: POST /connections/<provider>/connect { account? } (its sign-in URL; account is the
 *   handle to sign in as, where a provider needs one) and { code, state, iss? } (finish it), DELETE
 *   /connections/<provider> (disconnect), PUT /connections/<provider>/apps (decisions by DID).
 * - Custom ones, for appOS's own Add connection dialog: POST /connections/custom/probe { app, liveWorker?, url } (does the server sign
 *   people in itself?), POST /connections/custom { app, liveWorker?, url, label?, key? } (with the key the person
 *   typed there, or none), POST /connections/custom/oauth { app, liveWorker?, url, label? } (the server's sign-in
 *   URL) and { code, state, iss? } (finish it), DELETE /connections/custom/<id> (remove; with ?app= only that app's).
 * - An app frame's calls, which the shell relays with what the app's signed manifest declares: POST
 *   /connections/call { app, declared, id, request } and POST /connections/list { app, declared }.
 */
async function connectionsRoute(request: Request, path: string, user: string, env: Env, exports: any): Promise<Response> {
  const account = exports.GithubAccount.getByName(user);
  const body = () => objectBody(request, 2 * 1024 * 1024);
  const refused = (r: { refused: RefusalCode; message: string }) => fail(r.refused, r.message, REFUSAL_STATUS[r.refused] ?? 403);
  // A provider's sign-in and a custom server's both send the browser back to the page that asked: one of the shell's
  // own origins (the dashboard forwards the request at its own URL, and only writes from that origin).
  const origin = new URL(request.url).origin;
  const fromShell = () => shellOrigins(env).includes(origin);
  const runnerOf = (app: string, liveWorker: string) => {
    const ref = parseLiveWorkerId(liveWorker);
    return ref && ref.host === "cloud" ? { ref, stub: exports.AppRunner.getByName(instanceName(app, { className: ref.name, name: ref.key })) } : undefined;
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
      const file = typeof liveWorker === "string" ? runnerOf(app, liveWorker) : undefined;
      if (!file) return fail("bad-request", "liveWorker is the id of one of the app's files in the appOS cloud.", 400);
      const no: { error: string; message: string } | null = await file.stub.platformConnectionRefusal({ app, className: file.ref.name, user });
      if (no) return fail(no.error, no.message, 403);
    }
    return { app, url, ...(typeof liveWorker === "string" ? { liveWorker } : {}), ...(typeof label === "string" ? { label } : {}) };
  };
  /** The connection, added: the file it is for keeps its id (AppRunner platformConnectionBind), or it is taken back. */
  const added = async (c: CustomSummary | { refused: RefusalCode; message: string }, via: string): Promise<Response> => {
    if ("refused" in c) return refused(c);
    if (c.liveWorker) {
      const file = runnerOf(c.app, c.liveWorker)!;
      const bound: { ok: true } | { error: string; message: string } = await file.stub.platformConnectionBind({ app: c.app, className: file.ref.name, user, id: c.id, label: c.label, url: c.url });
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
      const s = (await account.summary()) as ConnectionsSummary;
      // Uses name only the file's members now; who left is a count (membersOnly).
      const custom = await Promise.all(
        s.custom.map(async (c) => {
          const file = c.uses && c.liveWorker ? runnerOf(c.app, c.liveWorker) : undefined;
          if (!c.uses) return c;
          const members: string[] | null | undefined = file ? await file.stub.platformMemberIds({ app: c.app, className: file.ref.name }).catch(() => undefined) : undefined;
          return membersOnly(c, members ?? undefined);
        }),
      );
      return json({ ...s, custom });
    }
    if (path === "/connections/call" && request.method === "POST") {
      const { app, declared, id, request: call } = await body();
      if (typeof app !== "string" || !parseDid(app)) return fail("bad-did", "Name the app by its DID.", 400);
      const r: ConnectionResult = await account.call({ app, declared: parseConnections(declared) }, id, call);
      log("connection", { app, provider: typeof id === "string" && providerOf(id) ? id : "custom", via: "shell", ...("ok" in r ? { status: r.ok.status } : { refused: r.refused }) });
      return "ok" in r ? json(r.ok) : refused(r);
    }
    if (path === "/connections/list" && request.method === "POST") {
      const { app, declared } = await body();
      if (typeof app !== "string" || !parseDid(app)) return fail("bad-did", "Name the app by its DID.", 400);
      return json({ connections: await account.list({ app, declared: parseConnections(declared) }) });
    }
    if (path === "/connections/custom/probe" && request.method === "POST") {
      // The same checks as adding, first: the dialog opens only for a connection this person may add.
      const input = await customInput(await body());
      if (input instanceof Response) return input;
      const r: { oauth: boolean; signIn?: string } | { refused: RefusalCode; message: string } = await account.probeCustom(input.url);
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
      if (b.code === undefined && b.state === undefined) {
        if (!fromShell()) return fail("bad-origin", "Add connections from appOS's own page.", 403);
        const input = await customInput(b);
        if (input instanceof Response) return input;
        const r: { url: string } | { refused: RefusalCode; message: string } = await account.startCustom(user, input, `${origin}/settings/connections`, typeof b.signIn === "string" ? b.signIn.slice(0, 253) : undefined);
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
      const gone: { removed: boolean; app?: string; liveWorker?: string } = await account.removeCustom(id, app);
      if (gone.removed && gone.app && gone.liveWorker) await runnerOf(gone.app, gone.liveWorker)?.stub.platformConnectionUnbind({ id, user }).catch(() => {});
      if (gone.removed) log("connection-removed", { app: gone.app });
      if (gone.removed || app !== undefined) return json({ removed: gone.removed });
      // Not theirs: one somebody else added for a file of theirs, which its owner takes off the file (Settings).
      const shared = ((await account.summary()) as ConnectionsSummary).shared.find((c) => c.id === id);
      if (!shared) return json({ removed: false });
      const off: { removed: boolean } = (await runnerOf(shared.app, shared.liveWorker)?.stub.platformConnectionUnbind({ id, user })) ?? { removed: false };
      // The file is gone, or no longer lists it: nothing left to show.
      if (!off.removed) await account.forgetShared(id);
      else log("connection-removed", { app: shared.app, via: "owner" });
      return json({ removed: true });
    }
    const m = /^\/connections\/([a-z][a-z0-9-]{0,31})(\/connect|\/apps)?$/.exec(path);
    const provider = m ? providerOf(m[1]!) : undefined;
    if (!provider) return fail("not-found", "Not found", 404);
    if (!m![2] && request.method === "DELETE") {
      const out = await account.disconnect(provider.id);
      log("connection-disconnected", { provider: provider.id, revoked: out.revoked });
      return json(out);
    }
    if (m![2] === "/connect" && request.method === "POST") {
      if (!env.APPOS_AI_KEYS_SECRET) return fail("unavailable", `This cloud can't keep ${provider.label} sign-ins yet.`, 503);
      const { code, state, iss, account: as, google } = await body();
      if (code === undefined && state === undefined) {
        if (!fromShell()) return fail("bad-origin", `Connect ${provider.label} from appOS's own page.`, 403);
        const r: { url: string } | { refused: RefusalCode; message: string } = await account.startConnect(user, provider.id, `${origin}/settings/${provider.id}`, typeof as === "string" ? as.slice(0, 600) : undefined, provider.id === "google" ? google : undefined);
        return "refused" in r ? refused(r) : json(r);
      }
      if (typeof code !== "string" || typeof state !== "string" || code.length > 512 || state.length > 128) return fail("bad-request", "Send { code, state }.", 400);
      const r: { login: string } | { refused: RefusalCode; message: string } = await account.finishConnect(user, provider.id, code, state, typeof iss === "string" ? iss.slice(0, 2048) : undefined);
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
      return json({ ok: true, decided: await account.setPolicies(user, provider.id, patch, decidedAt(request)) });
    }
  } catch (e) {
    if (e instanceof BodyTooBig) return fail("too-big", "Send JSON, under 2 MB.", 413);
    if (e instanceof SyntaxError) return fail("bad-request", "Send a JSON object.", 400);
    throw e;
  }
  return fail("not-found", "Not found", 404);
}

/** The DBAT key (KeyStore "dbat"): kept once read, as keyCache is (workers/cloud/worker.ts platformKeys). */
let dbatKeyCache: { signing: SigningKey; jwk: JsonWebKey } | undefined;

export class ShellEntry extends WorkerEntrypoint<Env> {
  // --- DBAT (workers/cloud/dbat.ts): the dashboard's broker routes (workers/dashboard/dbat.ts) call these.

  async #dbatKey(): Promise<{ signing: SigningKey; jwk: JsonWebKey }> {
    if (dbatKeyCache) return dbatKeyCache;
    const k = await this.ctx.exports.KeyStore.getByName("dbat").key();
    const { kty, crv, x } = k.publicJwk as JsonWebKey;
    return (dbatKeyCache = { signing: await importSigningKey(k.kid, k.privateJwk), jwk: { kty, crv, x, kid: k.kid, alg: "EdDSA", use: "sig" } as JsonWebKey });
  }

  #dbatStore = (sub: string) => this.ctx.exports.DbatStore.getByName(sub);

  /** The person an accounts access token names (a browser's sign-in), or undefined; NotAMember past members-only. */
  async #dbatPerson(accessToken: string, members?: string): Promise<string | undefined> {
    const headers = new Headers({ Authorization: `Bearer ${accessToken}` });
    if (members !== undefined) headers.set(MEMBERS_ONLY, members);
    return (await this.#person(new Request("https://appos-cloud.internal/api/cloud/dbat", { headers })))?.sub;
  }

  /** The key DBAT tokens are signed with, as a JWK Set: the host's jwks_uri. */
  async dbatJwks(): Promise<{ keys: JsonWebKey[] }> {
    return { keys: [(await this.#dbatKey()).jwk] };
  }

  /** A new broker cookie for the sign-in `sid` whose access token this is; undefined when it names nobody. */
  async dbatOpen(accessToken: string, sid: string, members?: string): Promise<string | undefined> {
    const sub = await this.#dbatPerson(accessToken, members).catch(() => undefined);
    return sub ? openBroker(this.#dbatStore, sub, sid) : undefined;
  }

  /** Sign-out, or the sign-in gone: ends the broker cookie's sign-in and its refresh cookies. */
  async dbatClose(value: string): Promise<void> {
    await closeBroker(this.#dbatStore, value);
  }

  /** The person let the shell on `origin` use their account (the host's own top-level page asked them). */
  async dbatApprove(accessToken: string, origin: string, members?: string): Promise<boolean> {
    const sub = await this.#dbatPerson(accessToken, members).catch(() => undefined);
    if (!sub) return false;
    await this.#dbatStore(sub).approve(origin);
    return true;
  }

  /** A top-level visit proved the sign-in `sid` live (workers/cloud/dbat-sessions.ts DBAT_SEEN_MS). */
  async dbatSeen(accessToken: string, sid: string, members?: string): Promise<void> {
    const sub = await this.#dbatPerson(accessToken, members).catch(() => undefined);
    if (sub) await this.#dbatStore(sub).seen(sid);
  }

  async dbatApproved(accessToken: string, origin: string, members?: string): Promise<boolean> {
    const sub = await this.#dbatPerson(accessToken, members).catch(() => undefined);
    return sub ? this.#dbatStore(sub).approved(origin) : false;
  }

  /**
   * A token for a requester the dashboard checked, from a refresh or broker cookie (workers/cloud/dbat.ts mintFor), each
   * checking the sign-in it came from (cloudDbatStore): `current` is the sign-in the request carried in this host's own
   * shell (null: none), undefined in another site's.
   */
  async dbatMint(input: { via: "refresh" | "broker"; cookie: string; requester: Requester; issuer: string; ownShell: boolean; current?: string | null }): Promise<MintResult> {
    if (!shellOrigins(this.env).includes(input.issuer)) return { ok: false, error: "invalid_request" };
    const { current, ...mint } = input;
    const r = await mintFor((sub) => cloudDbatStore(this.#dbatStore(sub), current), (await this.#dbatKey()).signing, mint);
    if (r.ok) log("dbat-token", { via: input.via, kind: "client_id" in input.requester ? "shell" : "app" });
    else log("dbat-refused", { via: input.via, error: r.error });
    return r;
  }

  /** The dashboard's record of sign-in renewals (workers/dashboard/renewal.ts, workers/cloud/renewals.ts). */
  renewalGet(id: string): Promise<string | null> {
    return this.ctx.exports.SignInRenewals.getByName("host").get(id);
  }

  renewalPut(id: string, value: string): Promise<void> {
    return this.ctx.exports.SignInRenewals.getByName("host").put(id, value);
  }

  /** An app's builds uploaded to the App Store, newest first: the dashboard lists them in the app's feed. */
  storeFeed(did: string): Promise<Upload[]> {
    return this.ctx.exports.AppStore.getByName(did).published();
  }

  storeHeads(dids: string[]): Promise<Record<string, Upload>> {
    return this.ctx.exports.AppStore.getByName(STORE_CATALOG).catalogHeads(dids);
  }

  /** The person a verified accounts token names, with the name and avatar it carries. */
  async #person(request: Request): Promise<({ sub: string; handle?: string } & Profile) | undefined> {
    // `Bearer`, or `DPoP` with its proof: a CLI's login bound to a key (workers/cloud/auth.ts, verifyRequest).
    if (!/^(Bearer|DPoP) /.test(request.headers.get("authorization") ?? "")) return undefined;
    // This host's auth adapter (workers/cloud/auth.ts): assistant-ui accounts.
    // Shared between requests, safely (workers/cloud/auth.ts, sharedVerify): this request is kept alive until its verify is done.
    verifyShared ??= sharedVerify(() => accountsAuth({ issuer: this.env.AUI_ISSUER, audience: this.env.AUI_AUDIENCE.split(/\s+/).filter(Boolean) }), (error) => log("verify-retry", { error }));
    const p = await verifyShared(request, (promise) => this.ctx.waitUntil(promise));
    // Kept for agents' refreshes (oauth-routes.ts memberNow), from every verified sign-in, a refused one too (first, so
    // a sign-in that no longer passes replaces a record that did); written when it changed, once per person per isolate.
    const membership = p && membershipOf(p);
    if (p && membership) {
      const seen = JSON.stringify(membership);
      if (membershipSeen.get(p.id) !== seen) {
        await this.ctx.exports.Directory.getByName("all").noteMembership(p.id, membership);
        membershipSeen.set(p.id, seen);
      }
    }
    // A CLI's device login (no web session) reaches /cli/* only, where what it gets is marked as a CLI's: put in the
    // shell's cookie, it would be a whole browser session.
    if (p && !p.web && !/^\/api\/cloud\/cli(\/|$)/.test(new URL(request.url).pathname)) return undefined;
    // Members only (workers/dashboard/members-only.ts): the dashboard names the extra members on a CLI's requests, whose
    // sign-in only the cloud verifies. Only the dashboard's binding reaches this entrypoint, with headers it wrote.
    const members = request.headers.get(MEMBERS_ONLY);
    if (p && members !== null && !p.member?.(members)) throw new NotAMember();
    return p ? { sub: p.id, name: p.name, image: p.image, handle: p.handle } : undefined;
  }

  async #mint(request: Request, path: string, user: string): Promise<Response> {
    const parts = path === "/cli/mint/sign-parts";
    if (request.method !== "POST" && !(parts && request.method === "PUT")) return fail("method", "POST it.", 405);
    try {
      if (parts) {
        // A build over the cap, signed in parts (mint.ts mintSignParts): POST ?did=&size= with its file list starts it,
        // PUT ?did=&id=&part= sends each part, POST ?did=&id= { etags } ends it and answers the integrity block.
        const q = new URL(request.url).searchParams;
        const id = q.get("id");
        if (request.method === "PUT") {
          const bytes = await readRequestCapped(request, BUNDLE_PART_BYTES);
          if (!bytes) return fail("too-big", `A part is at most ${BUNDLE_PART_BYTES >> 20} MB.`, 413);
          return json(await mintSignParts(this.ctx.exports, user, q.get("did"), { step: "part", id: id ?? "", part: Number(q.get("part")), bytes }));
        }
        if (id) {
          const body = (await jsonBody(request)) as { etags?: unknown } | null;
          const etags = body?.etags;
          if (!Array.isArray(etags) || etags.some((e) => typeof e !== "string")) return fail("bad-request", "Send the parts' etags, in order.", 400);
          return json(await mintSignParts(this.ctx.exports, user, q.get("did"), { step: "end", id, etags: etags as string[] }));
        }
        const list = await readRequestCapped(request, MAX_HEAD);
        if (!list) return fail("too-big", "The file list is too big.", 413);
        return json(await mintSignParts(this.ctx.exports, user, q.get("did"), { step: "begin", size: Number(q.get("size")), list }));
      }
      if (path === "/cli/mint/sign-secrets") {
        // A server secrets upload's payload (secrets.ts), signed with the key Mint holds for its app: { did, sig }.
        const payload = await readRequestCapped(request, MAX_UPLOAD_BYTES);
        if (!payload) return fail("too-big", SECRETS_TOO_BIG, 413);
        return json(await mintSignSecrets(this.ctx.exports, user, payload));
      }
      if (path === "/cli/mint/call") {
        const body = (await jsonBody(request)) as { op?: unknown; input?: unknown } | null;
        if (!body || typeof body.op !== "string") return fail("bad-request", "Send { op, input }.", 400);
        return json(await mintCall(this.ctx.exports, user, body.op, body.input));
      }
      const q = new URL(request.url).searchParams;
      const bytes = await readRequestCapped(request, MAX_DEPLOY_BYTES);
      if (!bytes) return fail("too-big", `A build is capped at ${MAX_DEPLOY_BYTES >> 20} MB.`, 413);
      if (!bytes.length) return fail("bad-request", "Send the app's .wbn (or .swbn) as the body.", 400);
      if (path === "/cli/mint/sign") {
        // Only the signed bundle comes back; publishing it is the App Store upload, which takes the proof.
        const s = await mintSign(this.ctx.exports, user, bytes);
        return new Response(s.swbn as Uint8Array<ArrayBuffer>, {
          headers: { "content-type": "application/octet-stream", "cache-control": "no-store", "x-appos-did": s.did, "x-appos-bundle-hash": s.hash, "x-appos-upload-proof": s.proof },
        });
      }
      return json(await mintDeploy(this.ctx.exports, user, { app: q.get("app") ?? "", bytes, note: q.get("note") ?? undefined, store: q.get("store") ?? undefined }));
    } catch (e) {
      if (e instanceof MintError) return fail(e.code, e.message, e.status);
      throw e;
    }
  }

  /**
   * GET /dbcr/<app DID>/start?flow=… and /dbcr/<app DID>/callback?code&state (oauth-signin.ts), from the person's
   * browser: the dashboard forwards the session (as for /api/cloud) and the flow cookie (DBCR_FLOW_HEADER).
   */
  async #dbcr(request: Request, app: string, route: "start" | "callback"): Promise<Response> {
    const q = new URL(request.url).searchParams;
    const ref = parseFileRef(route === "start" ? q.get("flow") : q.get("state"));
    const target = ref && parseTarget(`${API_PREFIX}actor/${ref.file}`);
    if (!ref || !target || target.kind !== "actor") return callbackPage("not-found");
    let user: string | undefined;
    try {
      user = await this.#user(request);
    } catch {
      user = undefined;
    }
    const runner = this.ctx.exports.AppRunner.getByName(instanceName(app, target));
    if (route === "start") {
      const back = shellReturn(q, shellOrigins(this.env));
      const r: { url: string } | { refused: string } = await runner.oauthStart({ user, app, flow: ref.nonce, ...(back ? { back } : {}) });
      if ("refused" in r) return back ? backToShell(back, r.refused) : callbackPage(r.refused);
      return new Response(null, { status: 302, headers: { location: r.url, "set-cookie": flowCookie(ref.nonce), "cache-control": "no-store", "referrer-policy": "no-referrer" } });
    }
    const r: { outcome: string; back?: { to: string; state: string } } = await runner.oauthCallback({
      user,
      app,
      state: q.get("state")!,
      ...(request.headers.get(DBCR_FLOW_HEADER) ? { cookie: request.headers.get(DBCR_FLOW_HEADER)! } : {}),
      ...(q.get("code") !== null ? { code: q.get("code")! } : {}),
      ...(q.get("error") !== null ? { error: q.get("error")! } : {}),
    });
    const res = r.back ? backToShell(r.back, r.outcome) : callbackPage(r.outcome);
    res.headers.append("set-cookie", flowCookie(null));
    return res;
  }

  async #user(request: Request): Promise<string | undefined> {
    return (await this.#person(request))?.sub;
  }

  /**
   * Errors in the signed-in person's shell and its apps' pages (workers/dashboard/src/lib/error-reports.ts): { app, reports }, `app` a
   * DID, an app from a URL's urlAppReportId or "appos-shell", each report one client-error line in Workers Logs. Who
   * sent it isn't logged.
   */
  async #errorReports(request: Request): Promise<Response> {
    const raw = await readRequestCapped(request, MAX_REPORTS_BYTES);
    if (!raw) return fail("too-big", `Error reports are capped at ${MAX_REPORTS_BYTES / 1024} KB a request.`, 413);
    let body: { app?: unknown } | null;
    try {
      body = JSON.parse(new TextDecoder().decode(raw)) as { app?: unknown } | null;
    } catch {
      return fail("bad-request", "Send JSON.", 400);
    }
    const app = body?.app;
    if (!isReportApp(app)) return fail("bad-app", `Name the app: its DID, an app from a URL's "<origin>#<label>", or "${SHELL_APP}".`, 400);
    const reports = readErrorReports(body);
    if (!reports) return fail("bad-request", `Send { app, reports }, at most ${MAX_REPORTS} reports.`, 400);
    const version = reportVersion((body as { version?: unknown }).version);
    for (const r of reports) log("client-error", { app, ...(version && { version }), code: r.code, message: r.message, route: r.route, count: r.count });
    return json({ kept: reports.length }, 202);
  }

  /**
   * Slow spots in the signed-in person's shell and its apps' pages (workers/dashboard/src/lib/perf-reports.ts): { app,
   * version?, reports }, each report one client-perf line in Workers Logs (times, element shapes, script URLs, the
   * path), which nomOS reads as perf groups. `app` is the shell's word for the frame it ran. Who sent it isn't logged.
   */
  async #perfReports(request: Request): Promise<Response> {
    const raw = await readRequestCapped(request, MAX_PERF_BYTES);
    if (!raw) return fail("too-big", `Perf reports are capped at ${MAX_PERF_BYTES / 1024} KB a request.`, 413);
    let body: { app?: unknown; version?: unknown } | null;
    try {
      body = JSON.parse(new TextDecoder().decode(raw)) as { app?: unknown; version?: unknown } | null;
    } catch {
      return fail("bad-request", "Send JSON.", 400);
    }
    const app = body?.app;
    if (!isReportApp(app)) return fail("bad-app", `Name the app: its DID, an app from a URL's "<origin>#<label>", or "${SHELL_APP}".`, 400);
    const reports = readPerfReports(body);
    if (!reports) return fail("bad-request", `Send { app, version?, reports }, at most ${MAX_PERF} reports.`, 400);
    const version = reportVersion(body?.version);
    for (const report of reports) log("client-perf", { app, ...(version && { version }), report });
    return json({ kept: reports.length }, 202);
  }

  /**
   * A file's address, /<owner's handle>/<folders>/<name>[.<extension>]: the file
   * it names, for someone who may open it. Anyone else gets the same 404 as for a path that names nothing.
   */
  async #resolvePath(p: string, user: string): Promise<Response> {
    const none = () => fail("not-found", "Nothing at that address, or it isn't shared with you.", 404);
    let segments: string[];
    try {
      segments = p.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
    } catch {
      return none();
    }
    if (segments.length < 2 || segments.length > 66) return none();
    let handle: string;
    try {
      handle = cleanHandle(segments[0]);
    } catch {
      return none();
    }
    const owner: string | null = await this.ctx.exports.Directory.getByName("all").userOf(handle);
    if (!owner) return none();
    const hit: { app: string; id: string } | null = await this.ctx.exports.Drive.getByName(owner).resolve(segments.slice(1));
    const ref = hit && parseLiveWorkerId(hit.id);
    if (!hit || !ref) return none();
    const store = this.ctx.exports.AppStore.getByName(hit.app);
    const [role, latest]: [Role | null, Deployed | null] = await Promise.all([store.roleOf(ref.name, ref.key, user), store.latest()]);
    if (!role) return none();
    return json({ app: hit.app, id: hit.id, role, ...(latest ? { hash: latest.bundleHash } : {}) });
  }

  /**
   * The person's file tree (workers/cloud/drive.ts). GET /drive: their folders and files' names. POST /drive { op, … }:
   * rename, move, mkdir, folder (rename or move one), rmdir.
   */
  async #drive(request: Request, path: string, user: string): Promise<Response> {
    const drive = this.ctx.exports.Drive.getByName(user);
    if (path === "/drive" && request.method === "GET") return json(await drive.list());
    const body = request.method === "POST" ? ((await jsonBody(request)) as Record<string, unknown> | null) : null;
    if (path === "/drive" && request.method === "POST") {
      const op = driveOp(body);
      if (!op) return fail("bad-request", "Send { op: rename | move | mkdir | folder | rmdir, … }.", 400);
      const r: ReturnType<Drive["change"]> = await drive.change(op);
      return r.error ? fail(r.error.code, r.error.message, r.error.status) : json(r);
    }
    return fail("not-found", "Not found", 404);
  }

  async fetch(request: Request): Promise<Response> {
    return leaving(request, () => this.#answer(request));
  }

  async #answer(request: Request): Promise<Response> {
    try {
      return await this.#route(request);
    } catch (e) {
      // Never a bare 500 to the shell: JSON it can read, and retry.
      if (e instanceof NotAMember) return fail("not-a-member", "appOS is private for now, and this account has no access.", 403);
      if (e instanceof SignInUnavailable) {
        log("sign-in-unavailable", { error: e.message.slice(0, 200) });
        return fail("sign-in-unavailable", "appOS couldn't check your sign-in just now. Try again.", 503);
      }
      // A call Cloudflare dropped on the way (runner-reset.ts isDropped): the next try goes through.
      if (isDropped(e)) {
        log("shell-cut", { path: new URL(request.url).pathname });
        return cutAnswer();
      }
      log("shell-error", { path: new URL(request.url).pathname, error: e instanceof Error ? e.message.slice(0, 300) : String(e) });
      return fail("cloud-error", "The appOS cloud hit an error. Try again.", 500);
    }
  }

  async #route(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api\/cloud/, "");
    const latest =/^\/bundles\/([^/]+)\/latest$/.exec(path);
    if (latest && request.method === "GET") {
      // The newest build anyone ran with this cloud. Public, but the dashboard keeps the hash of a store-only app's for
      // members (workers/dashboard/worker.ts storeOnlyLatest): the hash is what opens a build.
      const did = didIn(latest[1]);
      if (!did) return fail("bad-did", "Not a supported DID.", 400);
      const r: Deployed | null = await this.ctx.exports.AppStore.getByName(did).latest();
      return r
        ? json({ version: r.version, build: r.build, hash: r.bundleHash, did: r.did })
        : fail("not-found", "The cloud has no build of this app.", 404);
    }
    // Mint's public files (workers/cloud/mint.ts): its apps' DID documents and feeds, and each store's catalog. Public like
    // bundles by hash: the sandbox resolves the DIDs, appOS reads the feeds; a store's catalog is
    // there for whoever is given its link (Mint's page and CLI print it), and nothing in appOS reads it.
    const mintFile = request.method === "GET" || request.method === "HEAD" ? parseMintPath(path) : undefined;
    if (mintFile) {
      const doc = await mintPublic(this.ctx.exports, mintFile.store, mintFile.app, mintFile.file);
      if (!doc) return fail("not-found", "Mint has nothing here.", 404);
      const type = mintFile.file === "did.json" ? "application/did+json" : "application/json";
      return new Response(JSON.stringify(doc), { headers: { "Content-Type": type, "Cache-Control": "no-cache", "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff" } });
    }
    // A bundle over 32 MB, in parts (AppStore.beginParts, putParts): POST its first bytes with ?size, PUT each part
    // (?hash&upload&part, straight into the R2 upload, which only its id opens), POST the parts' etags (?hash&upload).
    // /bundles/<DID>/parts from a signed-in person, /store/<DID>/parts into the App Store, on the signature alone.
    const parts = /^\/(bundles|store)\/([^/]+)\/parts$/.exec(path);
    if (parts && (request.method === "POST" || request.method === "PUT")) {
      const did = didIn(parts[2]);
      if (!did) return fail("bad-did", "Not a supported DID.", 400);
      const by = parts[1] === "bundles" ? await this.#user(request) : "";
      if (by === undefined) return fail("signed-out", "Sign in to upload app backends.", 401);
      const q = url.searchParams;
      if (request.method === "PUT") {
        const [hash, upload, n] = [q.get("hash") ?? "", q.get("upload") ?? "", Number(q.get("part"))];
        if (!BUNDLE_HASH.test(hash) || !upload || !Number.isInteger(n) || n < 1 || n > MAX_PARTS_BUNDLE_BYTES / BUNDLE_PART_BYTES) {
          return fail("bad-request", "Name the upload and the part: ?hash=&upload=&part=.", 400);
        }
        if (!(await this.ctx.exports.AppStore.getByName(did).partOpen(hash, upload, n))) return fail("no-upload", "That upload isn't open: start it again.", 404);
        const bytes = await readRequestCapped(request, BUNDLE_PART_BYTES);
        if (!bytes) return fail("too-big", `A part is at most ${BUNDLE_PART_BYTES >> 20} MB.`, 413);
        try {
          const { etag } = await this.env.BLOBS.resumeMultipartUpload(bundleKey(did, hash), upload).uploadPart(n, bytes);
          return json({ etag });
        } catch (e) {
          return fail("no-upload", `That upload isn't open: ${e instanceof Error ? e.message : String(e)}`, 404);
        }
      }
      const to = new URL("https://store/parts");
      for (const name of ["size", "hash", "upload", "at", "sig"]) if (q.has(name)) to.searchParams.set(name, q.get(name)!);
      to.searchParams.set("did", did);
      if (by) to.searchParams.set("by", by);
      else to.searchParams.set("publish", "");
      return this.ctx.exports.AppStore.getByName(did).fetch(new Request(to, { method: "POST", body: request.body, headers: { "content-length": request.headers.get("content-length") ?? "" } }));
    }
    const m =/^\/bundles\/([^/]+)(?:\/((?:[0-9a-f]{64}){1,2}))?(\/info)?$/.exec(path);
    if (m) {
      const did = didIn(m[1]);
      if (!did) return fail("bad-did", "Not a supported DID.", 400);
      const store = this.ctx.exports.AppStore.getByName(did);
      // Read-only and public, for every app, members-only store apps' too: the hash is the capability. Anyone with a
      // share link, or a feed that lists the build, fetches it.
      if (request.method === "GET" && m[2] && m[3]) {
        const r: Deployed | null = await store.get(m[2]);
        return r
          ? json({ version: r.version, build: r.build, hash: r.bundleHash, did: r.did })
          : fail("not-found", "Unknown bundle.", 404);
      }
      // GET and HEAD of a bundle by hash: the dashboard worker redirects them to BUNDLES itself (toBundle).
      if (request.method === "POST" && !m[2]) {
        if (!(await this.#user(request))) return fail("signed-out", "Sign in to upload app backends.", 401);
        return store.fetch(
          new Request(`https://store/put?did=${encodeURIComponent(did)}`, {
            method: "POST",
            body: request.body,
            headers: { "content-length": request.headers.get("content-length") ?? "" },
          }),
        );
      }
      return fail("method", "Not allowed.", 405);
    }
    // An App Store upload, from the dashboard: the publisher's signature over this upload is the credential.
    const upload = /^\/store\/([^/]+)$/.exec(path);
    if (upload && request.method === "POST") {
      const did = didIn(upload[1]);
      if (!did) return fail("bad-did", "Not a supported DID.", 400);
      const to = new URL("https://store/put?publish");
      for (const name of ["at", "sig"]) if (url.searchParams.has(name)) to.searchParams.set(name, url.searchParams.get(name)!);
      to.searchParams.set("did", did);
      return this.ctx.exports.AppStore.getByName(did).fetch(
        new Request(to, {
          method: "POST",
          body: request.body,
          headers: { "content-length": request.headers.get("content-length") ?? "" },
        }),
      );
    }
    // An app out of the App Store (AppStore.remove): its publisher's signature is the credential.
    if (upload && request.method === "DELETE") {
      const did = didIn(upload[1]);
      if (!did) return fail("bad-did", "Not a supported DID.", 400);
      const q = url.searchParams;
      let signature: Uint8Array;
      try {
        signature = fromBase64(q.get("sig") ?? "");
      } catch {
        return fail("no-proof", "Send ?at=&sig=.", 403);
      }
      const r = await this.ctx.exports.AppStore.getByName(did).remove(did, Number(q.get("at")), signature);
      return "error" in r ? fail(r.error, r.message, r.status) : json(r);
    }
    // An app server's secrets: the publisher's signature is the credential (workers/cloud/secrets.ts).
    const sec = /^\/secrets\/([^/]+)$/.exec(path);
    if (sec && request.method === "POST") {
      const did = didIn(sec[1]);
      if (!did) return fail("bad-did", "Not a supported DID.", 400);
      const raw = await readRequestCapped(request, MAX_UPLOAD_BYTES);
      if (!raw) return fail("too-big", SECRETS_TOO_BIG, 413);
      let body: unknown;
      try {
        body = JSON.parse(new TextDecoder().decode(raw));
      } catch {
        return fail("bad-secrets", "Send JSON.", 400);
      }
      // Verified in the app's store, where its DID document can be read (AppStore.setSecrets).
      const r = await this.ctx.exports.AppStore.getByName(did).setSecrets(body, did);
      if ("error" in r) return fail(r.error, r.message, r.status);
      log("secrets-set", { app: did, rev: r.rev, count: r.names.length });
      return json(r);
    }
    // The webhook relay for hosts only their owner reaches (workers/cloud/relay.ts): a sender's delivery needs no
    // sign-in (the URL's key); the host's own calls carry its owner's accounts token, like a CLI's.
    if (path.startsWith("/hook/relay/") || path === "/cli/relay" || path.startsWith("/cli/relay/")) {
      const owner = path.startsWith("/cli/") ? await this.#user(request) : undefined;
      const relayed = await relayRoute(request, path, owner, shellOrigins(this.env)[0] ?? "", this.ctx.exports);
      if (relayed) return relayed;
    }
    // A webhook delivery to a LiveWorker (env.appos.webhookUrl()): no sign-in; the path's key names the LiveWorker.
    const hook = /^\/hook\/([^/]+)\/([^/]+)\/([A-Za-z0-9_-]{16,64})$/.exec(path);
    if (hook) {
      if (request.method !== "POST") return fail("method", "POST.", 405);
      let did: string;
      try {
        did = decodeURIComponent(hook[1]);
      } catch {
        return fail("not-found", "No such webhook.", 404);
      }
      const target = parseTarget(`${API_PREFIX}actor/${hook[2]}`);
      if (!parseDid(did) || !target || target.kind !== "actor") return fail("not-found", "No such webhook.", 404);
      const headers = new Headers(request.headers);
      headers.delete("x-appos-call");
      headers.set("x-appos-hook", hook[3]);
      return toRunner(
        () => this.ctx.exports.AppRunner.getByName(instanceName(did, target)),
        () => new Request("https://runner.invalid/_hook", { method: "POST", headers, body: request.body }),
      );
    }
    // appOS as the OAuth server for agents (workers/cloud/oauth-routes.ts): the public endpoints need no
    // sign-in; the consent page's calls check it themselves.
    const oauth = await oauthRoute(request, path, {
      origin: shellOrigins(this.env)[0] ?? "",
      exports: this.ctx.exports,
      keys: () => platformKeys(this.ctx.exports),
      accounts: accountsMembership(this.env, log),
      fetchDoc: (u, max) => getPublicWith(this.env, u, max, 5000, false),
      ownHost: (h) => {
        const hostOf = (o: string | undefined) => {
          try {
            return o ? new URL(o).hostname : "";
          } catch {
            return "";
          }
        };
        return isPlatformHost(h) || shellOrigins(this.env).some((o) => hostOf(o) === h) || storeOrigins(this.env).some((o) => hostOf(o) === h);
      },
      person: async () => {
        const p = await this.#person(request);
        if (!p) return undefined;
        const handle: string | null = await this.ctx.exports.Directory.getByName("all").handleOf(p.sub);
        return { sub: p.sub, ...(p.name ? { name: p.name } : {}), ...(handle ? { handle } : {}) };
      },
      log,
    });
    if (oauth) return oauth;
    // Live files have no owner: the link's key is the credential, so no sign-in.
    const file = await liveFileRoute(request, path, this.ctx.exports);
    if (file) return file;
    // Host-owned sign-in (oauth-signin.ts): the provider sends the person's browser back here with the code for an app's
    // file; it goes to that file's backend, which redeems it, only for the file's owner signed in here.
    const dbcr = request.method === "GET" ? dbcrRoute(path) : undefined;
    if (dbcr) return this.#dbcr(request, dbcr.app, dbcr.route);
    const person = await this.#person(request);
    const user = person?.sub;
    if (path === "/me" && request.method === "GET") {
      // Their handle (workers/cloud/handles.ts), claimed from their email's local part the first time.
      return json({ user: user ?? null, ...(user ? { handle: await this.ctx.exports.Directory.getByName("all").claim(user, person!.handle) } : {}) });
    }
    if (!user) return fail("signed-out", "Sign in with assistant-ui.", 401);
    if (path === "/error-reports" && request.method === "POST") return this.#errorReports(request);
    if (path === "/perf-reports" && request.method === "POST") return this.#perfReports(request);
    if (path === "/me/handle" && request.method === "PUT") {
      const body = (await jsonBody(request)) as { handle?: unknown } | null;
      const r: { handle?: string; error?: { code: string; message: string; status: number } } = await this.ctx.exports.Directory.getByName("all").set(user, body?.handle);
      return r.error ? fail(r.error.code, r.error.message, r.error.status) : json({ handle: r.handle });
    }
    const who = /^\/people\/([^/]+)$/.exec(path);
    if (who && request.method === "GET") {
      // Invite by handle: the person it names, with what appOS shows of them. Never an email.
      let handle: string;
      try {
        handle = cleanHandle(decodeURIComponent(who[1]));
      } catch {
        return fail("no-person", "No one has that handle.", 404);
      }
      const id: string | null = await this.ctx.exports.Directory.getByName("all").userOf(handle);
      if (!id) return fail("no-person", `No one has the handle @${handle}.`, 404);
      const profile: Profile | null = await this.ctx.exports.Inbox.getByName(id).profile().catch(() => null);
      return json({ id, handle, ...(profile?.name ? { name: profile.name } : {}), ...(profile?.image ? { image: profile.image } : {}) });
    }
    // Mint (workers/cloud/mint.ts), from its CLI on the person's device login: /cli/mint/call { op, input }, and
    // /cli/mint/deploy?app=&note=&store= with the bundle as the body, and /cli/mint/sign with an app's .wbn (a key Mint holds).
    // /cli/mint/sign-parts: the same for a build over the cap, in parts. /cli/mint/sign-secrets: a secrets upload's payload.
    if (path === "/cli/mint/call" || path === "/cli/mint/deploy" || path === "/cli/mint/sign" || path === "/cli/mint/sign-parts" || path === "/cli/mint/sign-secrets") return this.#mint(request, path, user);
    // A file's address: the page's, or a CLI's on its device login (the Board CLI's board attach).
    if ((path === "/path" || path === "/cli/path") && request.method === "GET") return this.#resolvePath(new URL(request.url).searchParams.get("p") ?? "", user);
    // The person's file tree (workers/cloud/drive.ts): the page's, or a CLI's on their device login.
    const drive = path === "/drive" || path.startsWith("/drive/") ? path : path === "/cli/drive" || path.startsWith("/cli/drive/") ? path.slice(4) : undefined;
    if (drive) return this.#drive(request, drive, user);
    // /token: the shell's, per app. /cli/token: the same for a CLI signed in by
    // device login (the dashboard worker sends it here only without an Origin);
    // its token says via: "cli", which AppEntry refuses from any browser.
    if ((path === "/token" || path === "/cli/token") && request.method === "POST") {
      const body = (await jsonBody(request)) as { app?: unknown; url?: unknown } | null;
      const cli = path === "/cli/token";
      // A CLI may name the app by a LiveWorker's CLI URL (…/api/cloud/cli/app/<DID>/actor/<id>), which carries the DID.
      const app = typeof body?.app === "string" ? body.app : cli && typeof body?.url === "string" ? (cliUrlApp(body.url) ?? "") : "";
      if (!parseDid(app)) return fail("bad-did", cli ? "Name the app by its DID ({ app }) or a live file's CLI URL ({ url })." : "Name the app by its DID.", 400);
      const { signing } = await platformKeys(this.ctx.exports);
      const { token, claims } = await mintAppToken(signing, {
        sub: user,
        aud: app,
        lbl: await labelForId(app),
        name: person!.name,
        img: person!.image,
        ...(cli ? { via: "cli" as const } : {}),
      });
      // What appOS last saw of this person, for LiveWorkers they are a member of but never opened.
      if (person!.name || person!.image) {
        await this.ctx.exports.Inbox.getByName(user).setProfile({ name: person!.name, image: person!.image }).catch(() => {});
      }
      if (cli) log("cli-token", { app });
      return json({ token, user, app, exp: claims.exp, expiresAt: claims.exp * 1000, lifetime: TOKEN_LIFETIME_S });
    }
    if (path === "/actors" && request.method === "GET") {
      // The user's LiveWorkers of every app, each with its app (its newest build here, for a device without it),
      // its name and folder (their Drive; a shared one's name is its owner's), and their folders.
      // And their Trash in every app, so a device without an app still lists (and restores) its deleted files.
      const per = await Promise.all(
        ((await this.ctx.exports.Inbox.getByName(user).apps()) as string[]).map(async (did) => {
          const store = this.ctx.exports.AppStore.getByName(did);
          const [liveWorkers, trashed, latest]: [ReturnType<AppStore["liveWorkersOf"]>, ReturnType<AppStore["trashOf"]>, Deployed | null] = await Promise.all([
            store.liveWorkersOf(user),
            store.trashOf(user),
            store.latest(),
          ]);
          if (!latest) return { files: [], trash: [] };
          const src = bundleUrl(did, latest.bundleHash);
          return {
            files: liveWorkers.map(({ owner, ...a }) => ({ ...a, owner: owner ?? user, app: { did, src } })),
            trash: trashed.map((t) => ({ id: t.id, ...(t.title ? { title: t.title } : {}), deleted: t.deleted, app: { did, src } })),
          };
        }),
      );
      const files = per.flatMap((p) => p.files);
      const directory = this.ctx.exports.Directory.getByName("all");
      // Their handle starts their files' paths (claimed here the first time, as on /me).
      const [mine, handle]: [ReturnType<Drive["list"]>, string] = await Promise.all([this.ctx.exports.Drive.getByName(user).list(), directory.claim(user, person!.handle)]);
      const folderOf = new Map(mine.folders.map((f) => [f.id, f]));
      const pathIn = (d: DriveFile) => {
        const out = [d.name];
        for (let at = d.folder, n = 0; at !== ROOT && n < 64; n++) {
          const f = folderOf.get(at);
          if (!f) break;
          out.unshift(f.name);
          at = f.parent;
        }
        return out;
      };
      const named = new Map<string, { name: string; folder?: string; path?: string }>();
      const pathOf = (h: string | null, segments: string[] | undefined) => (h && segments ? addressPath(h, segments) : undefined);
      for (const d of mine.files) if (d.trashed === undefined) named.set(`${d.app} ${d.id}`, { name: d.name, folder: d.folder, path: pathOf(handle, pathIn(d)) });
      const others = [...new Set(files.map((f) => f.owner).filter((o) => o !== user))];
      await Promise.all(
        others.map(async (o) => {
          const theirs = files.filter((f) => f.owner === o);
          const [got, theirHandle]: [((DriveFile & { path?: string[] }) | null)[], string | null] = await Promise.all([
            this.ctx.exports.Drive.getByName(o)
              .names(theirs.map((f) => ({ app: f.app.did, id: f.id })))
              .catch(() => theirs.map(() => null)),
            directory.handleOf(o),
          ]);
          // Theirs: its name and its address; which of their folders it is in stays theirs.
          got.forEach((d) => d && named.set(`${d.app} ${d.id}`, { name: d.name, path: pathOf(theirHandle, d.path) }));
        }),
      );
      return json({
        handle,
        folders: mine.folders,
        trash: per.flatMap((p) => p.trash),
        files: files.map(({ owner, ...f }) => {
          const d = named.get(`${f.app.did} ${f.id}`);
          return {
            ...f,
            ...(d ? { title: d.name, ...(owner === user && d.folder && d.folder !== ROOT ? { folder: d.folder } : {}), ...(d.path ? { path: d.path } : {}) } : {}),
          };
        }),
      });
    }
    // A change made under one account (the shell's grant outbox names it, ?as=) never lands in another's.
    const as = new URL(request.url).searchParams.get("as");
    if (as !== null && as !== user) return fail("other-user", "Someone else is signed in here now. This change waits for its own account.", 409);
    // Agent sessions (agent-session.ts): the Agents page's, or appos session on the CLI's device login.
    if (path === "/agents" || path.startsWith("/agents/") || path === "/cli/agents" || path.startsWith("/cli/agents/")) {
      return agentsRoute(request, path.startsWith("/cli/") ? path.slice(4) : path, user, path.startsWith("/cli/"), { origin: shellOrigins(this.env)[0] ?? "", exports: this.ctx.exports });
    }
    if (path === "/ai" || path.startsWith("/ai/")) return aiRoute(request, path, user, this.env, this.ctx.exports, (p) => this.ctx.waitUntil(p));
    if (path === "/roles" || path.startsWith("/roles/")) return rolesRoute(request, path, user, this.ctx.exports);
    if (path === "/connections" || path.startsWith("/connections/")) return connectionsRoute(request, path, user, this.env, this.ctx.exports);
    if (path === "/push" || path.startsWith("/push/")) return pushRoute(request, path, user, this.env, this.ctx.exports);
    if (path === "/notifications" && request.method === "GET") {
      return json({ notifications: await this.ctx.exports.Inbox.getByName(user).list() });
    }
    // Shares waiting on this person (AppRunner #sendInvite): GET lists them, POST { app, id, accept } answers one.
    if (path === "/invites" && request.method === "GET") {
      return json({ invites: await this.ctx.exports.Inbox.getByName(user).invites() });
    }
    if (path === "/invites" && request.method === "POST") {
      const body = (await jsonBody(request)) as { app?: unknown; id?: unknown; accept?: unknown } | null;
      const app = typeof body?.app === "string" ? body.app : "";
      const ref = typeof body?.id === "string" ? parseLiveWorkerId(body.id) : null;
      if (!parseDid(app) || !ref || ref.host !== "cloud" || typeof body?.accept !== "boolean") return fail("bad-request", "Send { app, id, accept }.", 400);
      const runner = this.ctx.exports.AppRunner.getByName(instanceName(app, { className: ref.name, name: ref.key }));
      const r: { ok: true } | { error: string; message: string; status: number } = await runner.platformAnswerInvite(user, body.accept);
      // Gone at the file (withdrawn, expired, deleted): gone from their Home too.
      if ("error" in r) {
        if (r.error === "no-invite") await this.ctx.exports.Inbox.getByName(user).removeInvite(app, body.id as string);
        return fail(r.error, r.message, r.status);
      }
      return json({ ok: true });
    }
    return fail("not-found", "Not found", 404);
  }
}
