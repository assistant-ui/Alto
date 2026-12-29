// ShellEntry: the Worker entrypoint the shell (the dashboard) calls: the cloud's API for the person signed in there.
// Moved out of worker.ts as it was.
import { WorkerEntrypoint } from "cloudflare:workers";
import { appRunner, appStore, didBatch, forAccount, keptDid, movedTo, publicDid, storageDid, storeOf } from "./identity/did/did-alias";
import { BUNDLE_HASH } from "../../packages/app-bundle/src/swbn/integrity";
import { MEMBERS_ONLY, NotAMember, SignInUnavailable, UNCONFIRMED, Unconfirmed, accountsAuth, sharedVerify, membershipOf } from "./identity/auth/auth";
import { labelForId, labelForUrl, parseDid } from "../../packages/app-bundle/src/swbn/identity";
import type { Upload } from "../dashboard/store-uploads";
import { BUNDLE_PART_BYTES, MAX_PARTS_BUNDLE_BYTES, type Deployed } from "./apps/deployment/deploy";
import { normalizeAppUrl } from "../dashboard/src/lib/remote";
import { API_PREFIX, cliUrlApp, isPlatformHost, parseTarget } from "./routing";
import { DBCR_FLOW_HEADER, backToShell, callbackPage, dbcrRoute, flowCookie, parseFileRef, shellReturn } from "./identity/oauth/sign-in";
import { parseLiveWorkerId, type Role } from "../dashboard/src/lib/live-workers/model";
import { membershipNow, oauthRoute } from "./identity/oauth/routes";
import { accountsMembership } from "./identity/auth/accounts-membership";
import { DISCORD_GATE, discordAccess, discordBegin, discordFinish, DISCORD_REQUIRED, type DiscordAccess, type DiscordFinish, type DiscordStore } from "./integrations/discord";
import { createLiveFile, liveFileRoute, SHARE_SIGNED_IN } from "./files/live/livefile";
import { relayRoute } from "./agents/relay/relay";
import { RESTORING } from "./identity/recovery/restore";
import { cutAnswer, isRestart, toRunner } from "./runtime/runner/runner-reset";
import { leaving, readJson, readRequestCapped } from "./platform/bodies";
import { modelCall } from "./ai/gateway";
import { MAX_AI_REQUEST } from "../dashboard/src/lib/ai-call";
import { parseLimitAlone, parsePolicy } from "./ai/account";
import { aiByRole, builtInRefuses, insteadOf, pickHolder } from "./roles";
import { endLines } from "./agents/sessions/assistant-line";
import { adminRoute } from "./identity/accounts/admin-changes";
import { mintOrigin, mintPublic } from "./identity/did/documents";
import { mintCall, mintDeploy, mintSign, mintSignParts, mintSignSecrets, publishApp, publishing, unpublishApp } from "./apps/publishing/mint";
import { MAX_DEPLOY_BYTES, MintError, parseMintPath } from "./apps/publishing/mint-core";
import { aiKeysSecret, isAiKey } from "./ai-keys";
import { membersOnly, parseConnectionPolicy, type CustomInput } from "./integrations/connections/account";
import { CUSTOM_ID, jsonAnswer, type ConnectionPolicy, type ConnectionResult, type ConnectionsSummary, type CustomSummary, type RefusalCode, type StreamedResult } from "./integrations/connections/connections";
import { providerOf } from "./integrations/connections/providers";
import { parseConnections } from "../../packages/app-bundle/src/swbn/manifest";
import type { AiDecision, AiSummary, SpendLimit } from "../../packages/ai/src/limits";
import { MAX_UPLOAD_BYTES, SECRETS_TOO_BIG } from "./apps/deployment/secrets";
import { fromBase64 } from "../../packages/app-bundle/src/swbn/keys";
import { ROOT, fileAtAddress, filesOnceAt } from "./files/drive/tree";
import { filePeople } from "./files/drive/people";
import { filesAsTheyCome, listFiles } from "./files/drive/list";
import { homeWrites } from "./files/drive/home-layout";
import { cleanHandle } from "../dashboard/src/lib/handles";
import { MAX_REPORTS_BYTES, SHELL_APP, errorReportLines, isReportApp, reportEvent, urlAppReportId } from "../dashboard/src/platform/telemetry/error-reports";
import { MAX_TIMINGS_BYTES, readTimings, timingFields } from "../dashboard/src/platform/telemetry/timings";
import { MAX_PERF, MAX_PERF_BYTES, readPerfReports, reportVersion } from "../dashboard/src/platform/telemetry/perf-reports";
import { TOKEN_LIFETIME_S, importSigningKey, isJkt, mintAppToken, type SigningKey } from "./identity/auth/token";
import { DBAT_TOKEN_S, closeBroker, cloudDbatStore, mintDbatToken, mintFor, openBroker, parseBrokerCookie, parseRefreshCookie, type MintResult, type Requester } from "./identity/auth/dbat";
import { DECIDED_AGE_MAX_MS, type By } from "./decided";
import type { AppStore } from "./apps/store/app-store";
import type { AppPerson } from "./identity/accounts/people";
import type { Holder } from "./identity/accounts/handles";
import type { Refused } from "./identity/accounts/directory";
import { NO_STORE, fail, json } from "./answers";
import { RECOVERY_LOG_PAGE } from "./identity/recovery/recovery-log-page";
import { agentsRoute } from "./agents/sessions/routes";
import { assistantFilesRoute } from "./agents/assistant-files";
import { agentbaseHostRoute, linesOn, named, registerHost } from "./agents/sessions/agentbase";
import { SESSION_APP } from "./agents/sessions/protocol";
import { deviceSummary, parseDevice, parsePushPolicy, pushDeviceId, pushEndpoint, vapidErrorCode, vapidKey, type PushDevice, type PushDeviceSummary, type PushPolicy, type PushSummary } from "./push";
import { STORE_CATALOG } from "./names";
import { NOT_OFFERED, isOffered } from "./apps/store/offers";
import type { Drive, DriveOp } from "./files/drive/owner";
import { type Env, LIMITS, shellOrigins } from "./platform/config";
import type { Profile } from "./files/sharing/inbox";
import { aiBudget, aiGrant } from "./ai/budget";
import { bundleKey, getPublicWith } from "./apps/store/bundles";
import { jsonBody, safeDecode } from "./runtime/requests";
import { log } from "./platform/log";
import { overBuilds } from "./platform/quota";
import { platformKeys } from "./identity/keys";
import { BUNDLE_MAX_BYTES } from "../../packages/app-bundle/src/swbn/updates";
import { CLIENT_IP_HEADER, GUEST_HEADER, GUEST_SET_HEADER, PERSON_HEADER } from "../../packages/protocol/src/cloud-headers";
import { ipBucket } from "../dashboard/src/files/livefile/protocol";
import { guestCookie, guestOf, isGuest } from "./files/guests/guest-id";
import { handOverRoute } from "./files/sharing/hand-over";
import { guestApp, guestBusy, guestRoute, guestToken } from "./files/guests/guest";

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
  "too-large": 413,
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

/** Who this isolate found in Alto's Discord lately (discord.ts), until when: a CLI's every call needn't ask the Directory. */
const discordSeen = new Map<string, number>();
const DISCORD_SEEN_MS = 60_000;

/** The accounts shut out while they are deleted (closing.ts), as this isolate last read them, at most a minute ago. */
let lockedOut: { at: number; users: ReadonlySet<string> } | undefined;
const LOCKED_SEEN_MS = 60_000;

/** This account is being deleted, or was (closing.ts): a 403. */
class AccountClosing extends Error {}

/** The Discord gate is on and this person isn't in Alto's Discord (discord.ts): a 403. */
class NotInDiscord extends Error {}
/** A change of somebody else's than who is signed in (PERSON_HEADER). */
class OtherPerson extends Error {}

/** The few ops on a person's Drive, from a page's or a CLI's JSON; undefined for anything else. */
function driveOp(body: Record<string, unknown> | null): DriveOp | undefined {
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  const op = str(body?.op);
  const app = str(body?.app);
  const id = str(body?.id);
  if ((op === "rename" || op === "move" || op === "save") && app && parseDid(app) && id) {
    // `from`: the name the person was shown; the change is refused when the file is called something else now.
    const from = str(body!.from);
    if (op === "rename") return { op, app, id, name: body!.name, ...(body!.auto === true ? { auto: true } : {}), ...(from !== undefined ? { from } : {}) };
    if (op === "save") return { op, app, id, name: body!.name, folder: str(body!.folder) ?? ROOT };
    return { op, app, id, folder: str(body!.folder) ?? ROOT, ...(from !== undefined ? { from } : {}) };
  }
  // A folder's look goes along as it came: drive/tree.ts says what one is.
  const look = { ...(body?.color !== undefined ? { color: body.color } : {}), ...(body?.icon !== undefined ? { icon: body.icon } : {}) };
  if (op === "mkdir") return { op, name: body!.name, parent: str(body!.parent) ?? ROOT, ...look };
  if (op === "folder" && id) return { op, id, ...(body!.name !== undefined ? { name: body!.name } : {}), ...(str(body!.parent) !== undefined ? { parent: str(body!.parent) } : {}), ...look };
  if (op === "rmdir" && id) return { op, id, ...(body!.all === true ? { all: true } : {}) };
  return undefined;
}

/**
 * Settings' AI (the user's own): GET /ai (key saved?, each app's policy and
 * spend today), PUT|DELETE /ai/key, PUT /ai/apps (policies by app), GET
 * /ai/refused (an app server's call refused since a time), GET|PUT /ai/instead (whether another provider may answer
 * an app whose own the AI gateway app has no key for), and POST
 * /ai/call, the shell's own model calls for an app.
 */
/**
 * When the person made the grant change a PUT …/apps carries, on the cloud's clock. Two rules decide which stands
 * (decided.ts), and each needs its own answer: one device's changes go in the order of its clicks (decidedBy, a number
 * that only grows), and different devices' by the time of the click, this, with the no winning while the two are too
 * close to tell. The device sends when it was made (?at=) and its clock as it sends (?now=), both on its own clock, so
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

/** The device a change was made on (?device=) and the click's place on its clock (?seq=), for decided.ts; none from an older page. */
export function decidedBy(request: Request): By | undefined {
  const q = new URL(request.url).searchParams;
  const device = q.get("device") ?? "";
  const clock = Number(q.get("seq"));
  return /^[\w-]{8,64}$/.test(device) && Number.isSafeInteger(clock) && clock > 0 ? { device, clock } : undefined;
}

/**
 * Web push (workers/cloud/push.ts), for the shell (workers/dashboard/src/lib/push.ts): GET /push, the key it subscribes
 * with and each app's notifications grant; PUT /push/apps { [did]: { allowed, name } | null }, from its grant outbox,
 * taken only over an earlier decision (decidedAt) and answering the one that stands; PUT /push/devices, a device's
 * subscription as PushSubscription.toJSON() gives it, with its browser's userAgent for its label; DELETE /push/devices
 * { endpoint }, a device turned off or signed out of. GET /push/devices lists the person's devices by id (pushDeviceId),
 * with when each was turned on and its label, never an endpoint or a key; DELETE /push/devices/<id> removes one from
 * another device, a lost or stolen one, so it gets no more pushes.
 */
export async function pushRoute(request: Request, path: string, user: string, env: Env, exports: any): Promise<Response> {
  const inbox = exports.Inbox.getByName(user);
  if (path === "/push" && request.method === "GET") {
    // A bad key is the cloud's to fix: the grants still read, and the shell offers no device.
    const key = await vapidKey(env)?.catch((e: unknown) => {
      log("push-error", { code: vapidErrorCode(e) });
      return undefined;
    });
    // Each app's grant is kept under the DID its data is (did-alias.ts), which its notices name it by.
    return json({ key: key?.publicKey ?? null, apps: await didBatch(exports).forDevices(await inbox.pushApps()) } satisfies PushSummary);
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
    const { kept, answer } = await forAccount(exports, patch);
    return json({ ok: true, decided: answer(await inbox.setPushApps(kept, decidedAt(request), decidedBy(request))) });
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
  return fail("not-found", "Not found", 404);
}

async function aiRoute(request: Request, path: string, user: string, env: Env, exports: any, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  const account = exports.AiAccount.getByName(user);
  const body = () => objectBody(request, MAX_AI_REQUEST);
  try {
    // Each app's grant, limit and spend are kept under the DID its data is (did-alias.ts).
    if (path === "/ai" && request.method === "GET") {
      const s: AiSummary = await account.summary();
      return json({ ...s, apps: await didBatch(exports).forDevices(s.apps) });
    }
    if (path === "/ai/refused" && request.method === "GET") {
      const url = new URL(request.url);
      const app = url.searchParams.get("app") ?? "";
      const since = Number(url.searchParams.get("since"));
      // Only an app server's calls are refused here, and an app from a URL has none (aiApp).
      if (!parseDid(app) || !Number.isFinite(since)) return fail("bad-request", "Name the app and a time.", 400);
      return json({ refused: await account.refusedSince(await storageDid(exports, app), since) });
    }
    if (path === "/ai/key" && request.method === "PUT") {
      const { key } = await body();
      if (!isAiKey(key)) return fail("bad-key", "That doesn't look like an Anthropic API key (sk-ant-…).", 400);
      if (!aiKeysSecret(env)) return fail("unavailable", "This cloud can't store AI keys yet.", 501);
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
      const patch: Record<string, AiDecision | { limit: SpendLimit } | null> = {};
      for (const [did, v] of Object.entries(raw)) {
        const limit = parseLimitAlone(v);
        const p = limit !== undefined ? { limit } : parsePolicy(v);
        if (!aiApp(did) || p === undefined) return fail("bad-policy", `Not a policy for ${did.slice(0, 80)}.`, 400);
        patch[did] = p;
      }
      if (Object.keys(patch).length > LIMITS.appsPerUser) return fail("bad-policy", "Too many apps at once.", 400);
      const { kept, answer } = await forAccount(exports, patch);
      // Limits alone go to a method of their own: an AiAccount still on the version before would take one for a no.
      const alone = Object.entries(kept).filter(([, p]) => p && !("allowed" in p)) as [string, { limit: SpendLimit }][];
      const grants = Object.fromEntries(Object.entries(kept).filter(([, p]) => !p || "allowed" in p)) as Record<string, AiDecision | null>;
      const decided = {
        ...(alone.length ? await account.setLimits(user, Object.fromEntries(alone.map(([did, p]) => [did, p.limit])), decidedAt(request), decidedBy(request)) : {}),
        ...(Object.keys(grants).length ? await account.setPolicies(user, grants, decidedAt(request), decidedBy(request)) : {}),
      };
      return json({ ok: true, decided: answer(decided) });
    }
    // Whether another provider may answer an app whose own the AI gateway app has no key for (roles.ts insteadOf).
    if (path === "/ai/instead" && request.method === "GET") {
      const app = new URL(request.url).searchParams.get("app") ?? "";
      if (!aiApp(app)) return fail("bad-did", "Name the app by its DID, or its URL for an app from a URL.", 400);
      return json(await insteadOf(exports, user, app));
    }
    if (path === "/ai/instead" && request.method === "PUT") {
      const { app, use, name, ok } = await body();
      if (typeof app !== "string" || !aiApp(app)) return fail("bad-did", "Name the app by its DID, or its URL for an app from a URL.", 400);
      if (typeof use !== "string" || !/^[a-z]{1,20}$/.test(use) || typeof name !== "string" || name.length > 40 || typeof ok !== "boolean") return fail("bad-request", "Send { app, use, name, ok }.", 400);
      await account.setInstead(user, await storageDid(exports, app), use, { ok, name });
      return json({ ok: true });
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
          modelId: typeof model === "string" ? model : null,
          streaming: true,
          body: new TextEncoder().encode(JSON.stringify(options ?? {})),
          signal: request.signal,
        },
        aiGrant(exports, user, app),
      );
      if (byRole) return byRole;
      const modelId = typeof model === "string" ? model : null;
      const res =
        (await builtInRefuses(modelId, aiGrant(exports, user, app))) ??
        (await modelCall({ modelId, streaming: true, options, signal: request.signal }, aiBudget(exports, user, app, waitUntil)));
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
 * { role, app } (app null: Alto's own). No app reaches these: an app's origin has no path to ShellEntry, so a role
 * changes only in Settings.
 */
async function rolesRoute(request: Request, user: string, env: Env, exports: any): Promise<Response> {
  const workspace = exports.Workspace.getByName(user);
  if (request.method === "GET") return json({ ...(await workspace.roles()), ...(linesOn(env, user) ? { hosts: true as const } : {}), ...(named(env.ALTO_ASSISTANT_FILES, user) ? { files: true as const } : {}) });
  if (request.method !== "PUT") return fail("not-found", "Not found", 404);
  let body: Record<string, unknown>;
  try {
    body = await objectBody(request, 4096);
  } catch {
    return fail("bad-request", "Send a JSON object.", 400);
  }
  const r = await pickHolder(exports, user, body.role, body.app ?? null);
  if (r instanceof Response) return r;
  // The app that was the assistant reads no agent from here on.
  if (body.role === "assistant") await endLines(exports, env, user, "ended");
  log("role-set", { role: body.role, app: body.app ?? null });
  return json(r);
}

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
 *   URL; { renew: <id> } for a new sign-in in the old one's place) and { code, state, iss? } (finish it), DELETE /connections/custom/<id> (remove; with ?app= only that app's).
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
      const no: { error: string; message: string } | null = await file.stub.platformConnectionRefusal({ app: file.app, className: file.ref.name, user });
      if (no) return fail(no.error, no.message, 403);
    }
    return { app: await batch.storageDid(app), url, ...(typeof liveWorker === "string" ? { liveWorker } : {}), ...(typeof label === "string" ? { label } : {}) };
  };
  /** A custom or shared connection, its app named by its newest DID. */
  const newest = async <T extends { app: string }>(c: T): Promise<T> => ({ ...c, app: await batch.publicDid(c.app) });
  /** The connection, added: the file it is for keeps its id (AppRunner platformConnectionBind), or it is taken back. */
  const added = async (c: CustomSummary | { refused: RefusalCode; message: string }, via: string): Promise<Response> => {
    if ("refused" in c) return refused(c);
    if (c.liveWorker) {
      const file = (await runnerOf(c.app, c.liveWorker))!;
      const bound: { ok: true } | { error: string; message: string } = await file.stub.platformConnectionBind({ app: file.app, className: file.ref.name, user, id: c.id, label: c.label, url: c.url });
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
      const { app, declared, id, request: call } = await body();
      if (typeof app !== "string" || !parseDid(app)) return fail("bad-did", "Name the app by its DID.", 400);
      const provider = typeof id === "string" ? providerOf(id) : undefined;
      const r: StreamedResult | ConnectionResult = await account.call({ app: await storageDid(exports, app), declared: parseConnections(declared) }, id, call, true);
      const said = (what: { status: number } | { refused: RefusalCode }) => log("connection", { app, provider: provider?.id ?? "custom", via: "shell", ...what });
      if ("refused" in r) {
        said({ refused: r.refused });
        return refused(r);
      }
      said({ status: r.ok.status });
      return new Response(jsonAnswer(r.ok, provider?.refusals, (code) => said({ refused: code })), { headers: { "Content-Type": "application/json", ...NO_STORE } });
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
        if (!fromShell()) return fail("bad-origin", "Add connections from Alto's own page.", 403);
        // Signing in again, for a connection of the person's agent sessions.
        if (b.renew !== undefined) {
          if (typeof b.renew !== "string" || !CUSTOM_ID.test(b.renew)) return fail("not-found", "No such connection.", 404);
          const r: { url: string } | { refused: RefusalCode; message: string } = await account.renewCustom(user, b.renew, SESSION_APP, `${origin}/settings/connections`);
          return "refused" in r ? refused(r) : json(r);
        }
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
      const gone: { removed: boolean; app?: string; liveWorker?: string } = await account.removeCustom(id, app === undefined ? undefined : await storageDid(exports, app));
      if (gone.removed && gone.app && gone.liveWorker) (await runnerOf(gone.app, gone.liveWorker))?.stub.platformConnectionUnbind({ id, user }).catch(() => {});
      if (gone.removed) log("connection-removed", { app: gone.app });
      if (gone.removed || app !== undefined) return json({ removed: gone.removed });
      // Not theirs: one somebody else added for a file of theirs, which its owner takes off the file (Settings).
      const shared = ((await account.summary()) as ConnectionsSummary).shared.find((c) => c.id === id);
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
        const r: { url: string } | { refused: RefusalCode; message: string } = await account.startConnect(user, provider.id, `${origin}/settings/${provider.id}`, typeof as === "string" ? as.slice(0, 600) : undefined);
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
      const { kept, answer } = await forAccount(exports, patch);
      return json({ ok: true, decided: answer(await account.setPolicies(user, provider.id, kept, decidedAt(request), decidedBy(request))) });
    }
  } catch (e) {
    if (e instanceof BodyTooBig) return fail("too-big", "Send JSON, under 2 MB.", 413);
    if (e instanceof SyntaxError) return fail("bad-request", "Send a JSON object.", 400);
    throw e;
  }
  return fail("not-found", "Not found", 404);
}

/** The DBAT key (KeyStore "dbat"): kept once read, as keyCache is (workers/cloud/identity/keys.ts platformKeys). */
let dbatKeyCache: { signing: SigningKey; jwk: JsonWebKey } | undefined;

/** What an access token says of itself. Only of one that #person has just verified. */
const claimsIn = (accessToken: string) => JSON.parse(new TextDecoder().decode(fromBase64(accessToken.split(".")[1]!))) as { iat: number; sid?: string };

/** An app's store as another object calls it: only the named calls, so the type check says which of the two (#storeOf, #storeToRead) a read belongs to. */
type StoreCalls<K extends keyof AppStore> = { [M in K]: AppStore[M] extends (...args: infer A) => infer R ? (...args: A) => Promise<Awaited<R>> : never };

export class ShellEntry extends WorkerEntrypoint<Env> {
  // --- DBAT (workers/cloud/identity/auth/dbat.ts): the dashboard's broker routes (workers/dashboard/dbat.ts) call these.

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
    return (await this.#person(new Request("https://alto-cloud.internal/api/cloud/dbat", { headers })))?.sub;
  }

  /** The key DBAT tokens are signed with, as a JWK Set: the host's jwks_uri. */
  async dbatJwks(): Promise<{ keys: JsonWebKey[] }> {
    return { keys: [(await this.#dbatKey()).jwk] };
  }

  /** A new broker cookie for the sign-in `sid` whose access token this is; undefined when it names nobody, or is from before they signed out. */
  async dbatOpen(accessToken: string, sid: string, members?: string): Promise<string | undefined> {
    const sub = await this.#dbatPerson(accessToken, members).catch(() => undefined);
    if (!sub) return undefined;
    const store = this.#dbatStore(sub);
    const { iat } = claimsIn(accessToken);
    let opened = false;
    const value = await openBroker(() => ({ open: async (hash, sid) => void (opened = await store.openFor(hash, sid, iat)) }), sub, sid);
    return opened ? value : undefined;
  }

  /**
   * Somebody signed out, with this access token of the sign-in. Until their browser has the answer it still sends that
   * token's cookie, which would open a new broker (workers/dashboard/dbat.ts mint). Not by the broker cookie: a browser may
   * have none.
   */
  async dbatSignOut(accessToken: string): Promise<void> {
    const sub = await this.#dbatPerson(accessToken).catch(() => undefined);
    const { sid, iat } = claimsIn(accessToken);
    if (sub && sid) await this.#dbatStore(sub).signedOut(sid, iat);
    // What their chat app had open to their computers from there ends too; another device's asks again.
    if (sub) await endLines(this.ctx.exports, this.env, sub, "again");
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

  /** A top-level visit proved the sign-in `sid` live (workers/cloud/identity/auth/dbat-sessions.ts DBAT_SEEN_MS). */
  async dbatSeen(accessToken: string, sid: string, members?: string): Promise<void> {
    const sub = await this.#dbatPerson(accessToken, members).catch(() => undefined);
    if (sub) await this.#dbatStore(sub).seen(sid);
  }

  async dbatApproved(accessToken: string, origin: string, members?: string): Promise<boolean> {
    const sub = await this.#dbatPerson(accessToken, members).catch(() => undefined);
    return sub ? this.#dbatStore(sub).approved(origin) : false;
  }

  /**
   * A token for a requester the dashboard checked, from a refresh or broker cookie (workers/cloud/identity/auth/dbat-record.ts mintFor), each
   * checking the sign-in it came from (cloudDbatStore): `current` is the sign-in the request carried in this host's own
   * shell (null: none), undefined in another site's.
   */
  async dbatMint(input: { via: "refresh" | "broker"; cookie: string; requester: Requester; issuer: string; ownShell: boolean; current?: string | null }): Promise<MintResult> {
    if (!shellOrigins(this.env).includes(input.issuer)) return { ok: false, error: "invalid_request" };
    const { current, ...mint } = input;
    // What the token needs besides the person's own record, read at once: nothing here uses the cookie or makes a token.
    const key = this.#dbatKey();
    key.catch(() => {});
    // Where the app's data is kept: read again below if this fails.
    const kept = "did" in input.requester ? storageDid(this.ctx.exports, input.requester.did).catch(() => {}) : undefined;
    // An app's token names the person by their id in that app (people.ts).
    const idIn = async (sub: string, did: string) => {
      await kept;
      const store = await this.#storeOf(did);
      for (let tries = 1; ; tries++) {
        try {
          return ((await store.peopleOf([sub])) as Record<string, AppPerson>)[sub]!.id;
        } catch (e) {
          if (tries === 3) throw e;
        }
      }
    };
    const sub = (input.via === "refresh" ? parseRefreshCookie(input.cookie) : parseBrokerCookie(input.cookie))?.sub;
    if (sub && (await this.#closing(sub))) return { ok: false, error: "login_required" };
    let r: MintResult;
    try {
      r = await mintFor((sub) => cloudDbatStore(this.#dbatStore(sub), current), (await key).signing, mint, undefined, idIn);
    } catch (e) {
      // No token rather than one naming the account: the broker asks again from its own cookie.
      log("dbat-error", { error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      r = { ok: false, error: "no_refresh" };
    }
    if (r.ok) log("dbat-token", { via: input.via, kind: "client_id" in input.requester ? "shell" : "app" });
    else log("dbat-refused", { via: input.via, error: r.error });
    return r;
  }

  // --- People without an account (guest.ts). `guest`: the value of their cookie, which the dashboard Worker keeps.

  /**
   * A token for an app's page in this host's own shell, for a guest with a draft of that app; nobody is signed in there. It
   * names them by their id in the app, as a person's does (dbatMint). `set`: the cookie's next value, when it is due.
   */
  async guestMint({ guest, requester, issuer }: { guest: string; requester: Requester; issuer: string }): Promise<{ ok: true; token: string; expires_in: number; set?: string } | { ok: false; error: "login_required" }> {
    const no = { ok: false, error: "login_required" } as const;
    if (!shellOrigins(this.env).includes(issuer) || !("did" in requester) || requester.shell !== issuer) return no;
    const { signing, verifying } = await platformKeys(this.ctx.exports);
    const known = await guestOf(guest, verifying);
    if (!known || (await guestBusy(this.env, known.guest)) || !(await guestApp(this.ctx.exports, requester.did))) return no;
    const app = await storageDid(this.ctx.exports, requester.did);
    if (!(await this.ctx.exports.Guest.getByName(known.guest).has(app))) return no;
    const sub = ((await appStore(this.ctx.exports, app).peopleOf([known.guest])) as Record<string, AppPerson>)[known.guest]!.id;
    const token = await mintDbatToken((await this.#dbatKey()).signing, { iss: issuer, aud: requester.did, sub, origin: requester.origin, scope: "app", own: true });
    log("dbat-token", { via: "guest", kind: "app" });
    return { ok: true, token, expires_in: DBAT_TOKEN_S, ...(known.old ? { set: await guestCookie(signing, known.guest) } : {}) };
  }

  /** They start to sign in: their drafts wait for it as if just opened. */
  async guestSeen(guest: string): Promise<void> {
    const known = await guestOf(guest, (await platformKeys(this.ctx.exports)).verifying);
    if (known) await this.ctx.exports.Guest.getByName(known.guest).touch();
  }

  // --- The Discord gate (discord.ts): the dashboard asks these for a person whose sign-in it verified.

  #discordStore = (): DiscordStore => this.ctx.exports.Directory.getByName("all");

  async #discordAccess(user: string, pressed = false): Promise<DiscordAccess> {
    if ((discordSeen.get(user) ?? 0) > Date.now()) return "member";
    const access = await discordAccess(this.#discordStore(), this.env, user, log, pressed);
    if (access !== "member") discordSeen.delete(user);
    else {
      if (discordSeen.size >= 10_000) discordSeen.clear();
      discordSeen.set(user, Date.now() + DISCORD_SEEN_MS);
    }
    return access;
  }

  /** Whether `user` may use Alto now, while the gate is on. */
  discordAccess(user: string, pressed = false): Promise<DiscordAccess> {
    return this.#discordAccess(user, pressed);
  }

  /** Connect Discord: the Discord page to send `user` to, coming back to `redirect`, then to `back`. */
  discordBegin(user: string, back: string, redirect: string, ask = false): Promise<string | null> {
    return discordBegin(this.#discordStore(), this.env, user, back, redirect, ask);
  }

  /** Discord's callback, for `user` signed in on the browser that brought it. */
  discordFinish(user: string, state: string, code: string, redirect: string): Promise<DiscordFinish> {
    return discordFinish(this.#discordStore(), this.env, user, state, code, redirect, log, (p) => this.ctx.waitUntil(p));
  }

  /** The dashboard's record of sign-in renewals (workers/dashboard/renewal.ts, workers/cloud/integrations/renewals.ts). */
  renewalGet(id: string): Promise<string | null> {
    return this.ctx.exports.SignInRenewals.getByName("host").get(id);
  }

  renewalPut(id: string, value: string): Promise<void> {
    return this.ctx.exports.SignInRenewals.getByName("host").put(id, value);
  }

  /** Installed apps' sign-in hand-offs (workers/dashboard/handoff.ts, workers/cloud/integrations/renewals.ts). */
  handoffBegin(id: string, value: string, key: string): Promise<boolean> {
    return this.ctx.exports.SignInRenewals.getByName("host").handoffBegin(id, value, key);
  }

  handoffLook(id: string): Promise<{ value: string; done: boolean } | null> {
    return this.ctx.exports.SignInRenewals.getByName("host").handoffLook(id);
  }

  handoffContinue(id: string, safari: string, had: string | null): Promise<"bound" | "again" | null> {
    return this.ctx.exports.SignInRenewals.getByName("host").handoffContinue(id, safari, had);
  }

  handoffKeep(id: string, safari: string, result: string, code: string): Promise<string | null> {
    return this.ctx.exports.SignInRenewals.getByName("host").handoffKeep(id, safari, result, code);
  }

  handoffRedeem(id: string, key: string, code: string): Promise<{ result: string } | { left: number } | null> {
    return this.ctx.exports.SignInRenewals.getByName("host").handoffRedeem(id, key, code);
  }

  /** An app's builds uploaded to the App Store, newest first: the dashboard lists them in the app's feed. */
  async storeFeed(did: string): Promise<Upload[]> {
    return (await this.#storeToRead(did)).published(did);
  }

  /** `did`'s app's store, under the DID its data is kept by (did-alias.ts). */
  async #storeOf(did: string): Promise<StoreCalls<"fetch" | "partOpen" | "peopleOf" | "remove" | "setSecrets">> {
    return storeOf(this.ctx.exports, did);
  }

  /** The same, only to read public builds from: doesn't wait for the list of moved apps while this isolate has a recent one. */
  #storeToRead(did: string): Promise<StoreCalls<"get" | "latest" | "published">> {
    return storeOf(this.ctx.exports, did, (work) => this.ctx.waitUntil(work));
  }

  /**
   * `items` with each `app` (and an `/a/<DID>/…` path) naming the app by its newest DID (did-alias.ts): the cloud keeps
   * what it stores under the DID the app's data was made under.
   */
  async #newest<T extends { app: string; path?: string }>(items: T[]): Promise<T[]> {
    const batch = didBatch(this.ctx.exports);
    return Promise.all(
      items.map(async (i) => {
        const did = await batch.publicDid(i.app);
        if (did === i.app) return i;
        const path = typeof i.path === "string" && i.path.startsWith(`/a/${encodeURIComponent(i.app)}/`) ? `/a/${encodeURIComponent(did)}/${i.path.slice(`/a/${encodeURIComponent(i.app)}/`.length)}` : i.path;
        return { ...i, app: did, ...(path !== undefined ? { path } : {}) };
      }),
    );
  }

  /** A refusal for a DID that moved to another (did-alias.ts movedTo): its app takes builds and secrets, and its removal, there now. Before every publisher's write. */
  async #movedOut(did: string): Promise<Response | undefined> {
    const to = await movedTo(this.ctx.exports, did);
    return to ? fail("moved", `This app moved to ${to}: publish, deploy, set secrets and remove it as ${to}.`, 409, { to }) : undefined;
  }

  storeHeads(dids: string[]): Promise<Record<string, Upload>> {
    return this.ctx.exports.AppStore.getByName(STORE_CATALOG).catalogHeads(dids);
  }

  /** Whether the account is shut out, being deleted. The Directory not answering keeps what was read, else lets them in: deleting waits (LOCK_MS) and looks again at its end. */
  async #closing(user: string): Promise<boolean> {
    if (!lockedOut || Date.now() - lockedOut.at > LOCKED_SEEN_MS) {
      const users: string[] | undefined = await this.ctx.exports.Directory.getByName("all").lockedOut().catch(() => undefined);
      if (users) lockedOut = { at: Date.now(), users: new Set(users) };
    }
    return lockedOut?.users.has(user) ?? false;
  }

  /** The person a verified accounts token names, with the name and avatar it carries. */
  async #person(request: Request): Promise<({ sub: string; handle?: string } & Profile) | undefined> {
    // `Bearer`, or `DPoP` with its proof: a CLI's login bound to a key (workers/cloud/identity/auth/auth.ts, verifyRequest).
    if (!/^(Bearer|DPoP) /.test(request.headers.get("authorization") ?? "")) return undefined;
    // This host's auth adapter (workers/cloud/identity/auth/auth.ts): assistant-ui accounts.
    // Shared between requests, safely (workers/cloud/identity/auth/auth.ts, sharedVerify): this request is kept alive until its verify is done.
    verifyShared ??= sharedVerify(() => accountsAuth({ issuer: this.env.AUI_ISSUER, audience: this.env.AUI_AUDIENCE.split(/\s+/).filter(Boolean) }), (error) => log("verify-retry", { error }));
    const p = await verifyShared(request, (promise) => this.ctx.waitUntil(promise));
    if (p && isGuest(p.id)) return undefined;
    // Made by a page of somebody signed in here before: another person's account never takes it.
    const by = request.headers.get(PERSON_HEADER);
    if (p && by !== null && by !== p.id) throw new OtherPerson();
    // Before anything of theirs is written.
    if (p && (await this.#closing(p.id))) throw new AccountClosing();
    // Kept for agents' refreshes (oauth/routes.ts memberNow), from every verified sign-in, a refused one too (first, so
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
    if (p?.confirmed === false) throw new Unconfirmed();
    // The Discord gate (discord.ts), on the same requests.
    if (p && request.headers.get(DISCORD_GATE) === "1" && (await this.#discordAccess(p.id)) !== "member") throw new NotInDiscord();
    return p ? { sub: p.id, name: p.name, image: p.image, handle: p.handle } : undefined;
  }

  async #mint(request: Request, path: string, user: string): Promise<Response> {
    const parts = path === "/cli/mint/sign-parts";
    if (request.method !== "POST" && !(parts && request.method === "PUT")) return fail("method", "POST it.", 405);
    try {
      if (parts) {
        // A build over the cap, signed in parts (mint.ts mintSignParts): POST ?did=&size= starts it, PUT ?did=&id=&part=
        // sends each part, POST ?did=&id= { etags } ends it and answers the signature.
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
        return json(await mintSignParts(this.ctx.exports, user, q.get("did"), { step: "begin", size: Number(q.get("size")) }));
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
      if (!bytes.length) return fail("bad-request", "Send the app's .wbn as the body.", 400);
      if (path === "/cli/mint/sign") {
        // Only the signed bundle comes back; publishing it is the App Store upload, which takes the proof.
        const s = await mintSign(this.ctx.exports, user, bytes);
        return new Response(s.bundle as Uint8Array<ArrayBuffer>, {
          headers: { "content-type": "application/octet-stream", "cache-control": "no-store", "x-alto-did": s.did, "x-alto-bundle-hash": s.hash, "x-alto-upload-proof": s.proof },
        });
      }
      const over = await overBuilds(this.ctx.exports, user, bytes.length);
      if (over) return over;
      return json(await mintDeploy(this.ctx.exports, user, { app: q.get("app") ?? "", bytes, note: q.get("note") ?? undefined, store: q.get("store") ?? undefined }));
    } catch (e) {
      if (!(e instanceof MintError)) throw e;
      // Something here didn't answer, which nobody else would see. Never who asked, nor for which app.
      if (e.status === 503) log("mint-unavailable", { path, code: e.code, cause: e.cause });
      return fail(e.code, e.message, e.status);
    }
  }

  /**
   * The shell's Publish (mint.ts, alto.town). GET /publish: the person's public name and what they published. POST
   * /publish?app= with the app's .wbn: publishes its next build, or with ?once=&name= a new app (mint.ts publishApp). DELETE
   * /publish?app=: takes it off. Both
   * name whom the page asked for, ?as=: another tab may have signed someone else in since, and a publish can't be undone.
   */
  async #publish(request: Request, user: string): Promise<Response> {
    const q = new URL(request.url).searchParams;
    try {
      if (request.method === "GET") return json(await publishing(this.ctx.exports, user));
      if (q.get("as") !== user) return fail("other-user", "Someone else is signed in now. Close this and open it again.", 409);
      if (request.method === "DELETE") return json(await unpublishApp(this.ctx.exports, user, q.get("app") ?? ""));
      if (request.method !== "POST") return fail("method", "POST it.", 405);
      const bytes = await readRequestCapped(request, MAX_DEPLOY_BYTES);
      if (!bytes) return fail("too-big", `An app of over ${MAX_DEPLOY_BYTES >> 20} MB can't be published yet.`, 413);
      const over = await overBuilds(this.ctx.exports, user, bytes.length);
      if (over) return over;
      return json(await publishApp(this.ctx.exports, user, { bytes, app: q.get("app") ?? undefined, once: q.get("once") ?? undefined, name: q.get("name") ?? undefined }));
    } catch (e) {
      if (e instanceof MintError) return fail(e.code, e.message, e.status);
      throw e;
    }
  }

  /**
   * GET /dbcr/<app DID>/start?flow=… and /dbcr/<app DID>/callback?code&state (oauth/sign-in.ts), from the person's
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
    // The DID the file's data is kept under (did-alias.ts): the runner checks the flow by it.
    const kept = await storageDid(this.ctx.exports, app);
    app = kept;
    const runner = appRunner(this.ctx.exports, kept, target);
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
   * Errors in the signed-in person's shell and its apps' pages (workers/dashboard/src/platform/telemetry/error-reports.ts): { app, reports }, `app` a
   * DID, an app from a URL's urlAppReportId or "alto-shell" ("appos-shell" from an older shell), each report one client-error line in Workers Logs (shell-count for one of the shell's counts). Who
   * sent it isn't logged.
   */
  async #errorReports(request: Request): Promise<Response> {
    const r = errorReportLines(await readRequestCapped(request, MAX_REPORTS_BYTES));
    if ("refused" in r) return fail(r.refused.code, r.refused.message, r.refused.status);
    for (const line of r.lines) log(reportEvent(line), line);
    return json({ kept: r.lines.length }, 202);
  }

  /**
   * Slow spots in the signed-in person's shell and its apps' pages (workers/dashboard/src/platform/telemetry/perf-reports.ts): { app,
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
   * How long the signed-in person's shell took, fast or slow (workers/dashboard/src/platform/telemetry/timings.ts): counts by fixed
   * words, one shell-timings line in Workers Logs, which nomOS adds up. The line doesn't say who sent it. Counted per person.
   */
  async #shellTimings(request: Request, user: string): Promise<Response> {
    if (this.env.TIMINGS_LIMIT && !(await this.env.TIMINGS_LIMIT.limit({ key: user })).success) return fail("too-many", "Too many at once.", 429);
    const timings = readTimings(await readRequestCapped(request, MAX_TIMINGS_BYTES));
    if (!timings) return fail("bad-request", `Send { version, device, net, rows }, at most ${MAX_TIMINGS_BYTES / 1024} KB.`, 400);
    log("shell-timings", timingFields(timings));
    return json({ kept: timings.rows.length }, 202);
  }

  /**
   * A file's address, /<owner's handle>/<folders>/<name>[.<extension>]: the file
   * it names, for someone who may open it. Anyone else gets the same 404 as for a path that names nothing.
   */
  async #resolvePath(p: string, user: string): Promise<Response> {
    const none = () => fail("not-found", "Nothing at that address, or it isn't shared with you.", 404);
    const now = await fileAtAddress(this.ctx.exports, p);
    const hits = now ? [{ ...now.hit, ref: now.ref }] : await filesOnceAt(this.ctx.exports, p);
    // All at once: how long it takes doesn't say how many there were.
    const found = await Promise.all(
      hits.map(async (hit) => {
        const store = appStore(this.ctx.exports, keptDid(hit.app));
        const [role, latest]: [Role | null, Deployed | null] = await Promise.all([store.roleOf(hit.ref.name, hit.ref.key, user), store.latest()]);
        return role ? { hit, role, latest } : undefined;
      }),
    );
    const at = found.find((f) => f !== undefined);
    if (!at) return none();
    // Drive keeps the DID the file was made under; devices know its app by its newest (did-alias.ts).
    return json({ app: await publicDid(this.ctx.exports, at.hit.app), id: at.hit.id, role: at.role, ...(at.latest ? { hash: at.latest.bundleHash } : {}) });
  }

  /**
   * The person's file tree (workers/cloud/files/drive/tree.ts). GET /drive: their folders and files' names. POST /drive { op, … }:
   * rename, move, save, mkdir, folder (rename or move one, or change its look), rmdir (`all`: with the folders in it).
   */
  async #drive(request: Request, path: string, user: string): Promise<Response> {
    const drive = this.ctx.exports.Drive.getByName(user);
    if (path === "/drive" && request.method === "GET") {
      // Drive keeps the DID each file was made under; devices know its app by its newest (did-alias.ts).
      const listed = (await drive.list()) as ReturnType<Drive["list"]>;
      return json({ ...listed, files: await this.#newest(listed.files) });
    }
    const body = request.method === "POST" ? ((await jsonBody(request)) as Record<string, unknown> | null) : null;
    if (path === "/drive" && request.method === "POST") {
      const op = driveOp(body);
      if (!op) return fail("bad-request", "Send { op: rename | move | save | mkdir | folder | rmdir, … }.", 400);
      if ("app" in op && typeof op.app === "string") op.app = await storageDid(this.ctx.exports, op.app);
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
      if (e instanceof NotAMember) return fail("not-a-member", "Alto is private for now, and this account has no access.", 403);
      if (e instanceof Unconfirmed) return fail("unconfirmed", UNCONFIRMED, 403);
      if (e instanceof AccountClosing) return fail("account-closing", "This account is being deleted, or was. Write to privacy@assistant-ui.com if you didn't ask for that.", 403);
      if (e instanceof OtherPerson) {
        log("other-person-refused", {});
        return fail("other-user", "Someone else is signed in now.", 409);
      }
      if (e instanceof NotInDiscord) return fail("discord-required", DISCORD_REQUIRED, 403);
      if (e instanceof SignInUnavailable) {
        log("sign-in-unavailable", { error: e.message.slice(0, 200) });
        return fail("sign-in-unavailable", "Alto couldn't check your sign-in just now. Try again.", 503);
      }
      // An error keeps only its message from one object to another.
      if (e instanceof Error && e.message === RESTORING) return fail("restoring", RESTORING, 503);
      // A call a deploy or Cloudflare cut off (runner-reset.ts isRestart).
      if (isRestart(e)) {
        log("shell-cut", { path: new URL(request.url).pathname });
        return cutAnswer(request.method);
      }
      log("shell-error", { path: new URL(request.url).pathname, error: e instanceof Error ? e.message.slice(0, 300) : String(e) });
      return fail("cloud-error", "The Alto cloud hit an error. Try again.", 500);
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
      const r: Deployed | null = await (await this.#storeToRead(did)).latest();
      return r
        ? json({ version: r.version, build: r.build, hash: r.bundleHash, did: r.did })
        : fail("not-found", "The cloud has no build of this app.", 404);
    }
    // Apps moving to another DID (did-moves.ts, AUI-1063). Public: the committed moves, which every device follows; with
    // ?from=<DID>, that app's move, its documents read again first (at most once a minute): App info asks it for the
    // app it shows, and a publisher can, to see where their move stands. POST: a did:key's move op (identity.ts MoveOp),
    // which anyone may bring: it proves itself (DidMoves.propose).
    if (path === "/did-moves" && request.method === "GET") {
      const moves = this.ctx.exports.DidMoves.getByName("all");
      const from = url.searchParams.get("from");
      if (from === null) return json({ moves: await moves.committed() }, 200, { "Cache-Control": "public, max-age=300" });
      if (!parseDid(from)) return fail("bad-did", "Not a supported DID.", 400);
      return json({ move: await moves.watch(from) });
    }
    if (path === "/did-moves" && request.method === "POST") {
      const op = await readJson(request, 4096);
      if (!op || typeof op !== "object") return fail("bad-request", "Send the move op as JSON (did, to, key, sig).", 400);
      let move: unknown;
      try {
        move = await this.ctx.exports.DidMoves.getByName("all").propose(op);
      } catch (e) {
        const message = e instanceof Error ? e.message : "";
        if (message.startsWith("Not a did:key's move op")) return fail("bad-op", message, 400);
        // DidMoves from before propose, for the minutes a deploy takes, or a failed read: the op is good again later.
        return json({ error: "try-again", message: "The host couldn't take the move now. Try again." }, 503, { "Retry-After": "60" });
      }
      return json({ move });
    }
    // The Alto Recovery Log (recovery-log.ts, AUI-1063): public, all of it. recovery-log-page.ts describes these paths.
    const logPath = request.method === "GET" ? /^\/recovery-log(?:\/(checkpoint|key|entries|inclusion|consistency))?$/.exec(path) : null;
    if (logPath) {
      const text = (body: string) => new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff" } });
      const recovery = this.ctx.exports.RecoveryLog.getByName("log");
      if (!logPath[1]) return text(RECOVERY_LOG_PAGE);
      if (logPath[1] === "checkpoint") return text(await recovery.checkpoint());
      if (logPath[1] === "key") return text(`${await recovery.vkey()}\n`);
      const open = { "Access-Control-Allow-Origin": "*" };
      if (logPath[1] === "entries") return json({ entries: await recovery.entries() }, 200, open);
      const count = (name: string) => (/^(0|[1-9]\d{0,14})$/.test(url.searchParams.get(name) ?? "") ? Number(url.searchParams.get(name)) : -1);
      const [a, b] = logPath[1] === "inclusion" ? [count("index"), count("size")] : [count("from"), count("to")];
      const hashes = a < 0 || b < 0 ? undefined : await (logPath[1] === "inclusion" ? recovery.inclusion(a, b) : recovery.consistency(a, b));
      return hashes ? json({ hashes }, 200, open) : fail("bad-request", "The log has no such tree or entry.", 400);
    }
    // Mint's public files (workers/cloud/apps/publishing/mint.ts): its apps' DID documents and feeds, and each store's catalog. Public like
    // bundles by hash: the sandbox resolves the DIDs, Alto reads the feeds; a store's catalog is
    // there for whoever is given its link (Mint's page and CLI print it), and nothing in Alto reads it.
    // On the host their DIDs name alone, never alto-os.com.
    const mintFile = (request.method === "GET" || request.method === "HEAD") && url.origin === mintOrigin(this.env) ? parseMintPath(path) : undefined;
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
      const moved = await this.#movedOut(did);
      if (moved) return moved;
      const q = url.searchParams;
      if (request.method === "PUT") {
        const [hash, upload, n] = [q.get("hash") ?? "", q.get("upload") ?? "", Number(q.get("part"))];
        if (!BUNDLE_HASH.test(hash) || !upload || !Number.isInteger(n) || n < 1 || n > MAX_PARTS_BUNDLE_BYTES / BUNDLE_PART_BYTES) {
          return fail("bad-request", "Name the upload and the part: ?hash=&upload=&part=.", 400);
        }
        if (!(await (await this.#storeOf(did)).partOpen(hash, upload, n))) return fail("no-upload", "That upload isn't open: start it again.", 503);
        const bytes = await readRequestCapped(request, BUNDLE_PART_BYTES);
        if (!bytes) return fail("too-big", `A part is at most ${BUNDLE_PART_BYTES >> 20} MB.`, 413);
        try {
          const { etag } = await this.env.BLOBS.resumeMultipartUpload(bundleKey(did, hash), upload).uploadPart(n, bytes);
          return json({ etag });
        } catch (e) {
          return fail("no-upload", `That upload isn't open: ${e instanceof Error ? e.message : String(e)}`, 503);
        }
      }
      // A start says its whole size (beginParts holds it to that); its end only names the parts.
      if (by && !q.has("hash")) {
        const size = Number(q.get("size"));
        const over = Number.isSafeInteger(size) && size > 0 ? await overBuilds(this.ctx.exports, by, size) : undefined;
        if (over) return over;
      }
      const to = new URL("https://store/parts");
      for (const name of ["size", "hash", "upload", "at", "sig"]) if (q.has(name)) to.searchParams.set(name, q.get(name)!);
      to.searchParams.set("did", did);
      if (by) to.searchParams.set("by", by);
      else to.searchParams.set("publish", "");
      return (await this.#storeOf(did)).fetch(new Request(to, { method: "POST", body: request.body, headers: { "content-length": request.headers.get("content-length") ?? "" } }));
    }
    const m =/^\/bundles\/([^/]+)(?:\/((?:[0-9a-f]{64}){1,2}))?(\/info)?$/.exec(path);
    if (m) {
      const did = didIn(m[1]);
      if (!did) return fail("bad-did", "Not a supported DID.", 400);
      // Read-only and public, for every app, members-only store apps' too: the hash is the capability. Anyone with a
      // share link, or a feed that lists the build, fetches it.
      if (request.method === "GET" && m[2] && m[3]) {
        const r: Deployed | null = await (await this.#storeToRead(did)).get(m[2]);
        return r
          ? json({ version: r.version, build: r.build, hash: r.bundleHash, did: r.did })
          : fail("not-found", "Unknown bundle.", 404);
      }
      // GET and HEAD of a bundle by hash: the dashboard worker redirects them to BUNDLES itself (toBundle).
      if (request.method === "POST" && !m[2]) {
        const by = await this.#user(request);
        if (!by) return fail("signed-out", "Sign in to upload app backends.", 401);
        const moved = await this.#movedOut(did);
        if (moved) return moved;
        // A body that doesn't say its size counts as the most one may be.
        const over = await overBuilds(this.ctx.exports, by, Math.min(Number(request.headers.get("content-length")) || BUNDLE_MAX_BYTES, BUNDLE_MAX_BYTES));
        if (over) return over;
        return (await this.#storeOf(did)).fetch(
          new Request(`https://store/put?did=${encodeURIComponent(did)}&by=${encodeURIComponent(by)}`, {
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
      const moved = await this.#movedOut(did);
      if (moved) return moved;
      return (await this.#storeOf(did)).fetch(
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
      const moved = await this.#movedOut(did);
      if (moved) return moved;
      const q = url.searchParams;
      let signature: Uint8Array;
      try {
        signature = fromBase64(q.get("sig") ?? "");
      } catch {
        return fail("no-proof", "Send ?at=&sig=.", 403);
      }
      const r = await (await this.#storeOf(did)).remove(did, Number(q.get("at")), signature);
      return "error" in r ? fail(r.error, r.message, r.status) : json(r);
    }
    // An app server's secrets: the publisher's signature is the credential (workers/cloud/apps/deployment/secrets.ts).
    const sec = /^\/secrets\/([^/]+)$/.exec(path);
    if (sec && request.method === "POST") {
      const did = didIn(sec[1]);
      if (!did) return fail("bad-did", "Not a supported DID.", 400);
      // An app's secrets have a size of their own (secrets.ts), but anyone can make apps: so many uploads per network,
      // as live files, in a count apart from theirs. No address: a dashboard a deploy behind, for some minutes.
      const ip = request.headers.get(CLIENT_IP_HEADER);
      const quota: { ok: boolean; retryAfter?: number } = ip === null ? { ok: true } : await this.ctx.exports.FileQuota.getByName(`secrets:${ipBucket(ip)}`).take();
      if (!quota.ok) {
        log("secrets-rate-limited", {});
        return json({ error: "rate-limited", message: "Too many secrets uploads from this network. Try again later." }, 429, { "Retry-After": String(quota.retryAfter ?? 3600) });
      }
      const raw = await readRequestCapped(request, MAX_UPLOAD_BYTES);
      if (!raw) return fail("too-big", SECRETS_TOO_BIG, 413);
      let body: unknown;
      try {
        body = JSON.parse(new TextDecoder().decode(raw));
      } catch {
        return fail("bad-secrets", "Send JSON.", 400);
      }
      const moved = await this.#movedOut(did);
      if (moved) return moved;
      // Verified in the app's store, where its DID document can be read (AppStore.setSecrets).
      const r = await (await this.#storeOf(did)).setSecrets(body, did);
      if ("error" in r) return fail(r.error, r.message, r.status);
      log("secrets-set", { app: did, rev: r.rev, count: r.names.length });
      return json(r);
    }
    // The webhook relay for hosts only their owner reaches (workers/cloud/agents/relay/relay.ts): a sender's delivery needs no
    // sign-in (the URL's key); the host's own calls carry its owner's accounts token, like a CLI's.
    if (path.startsWith("/hook/relay/") || path === "/cli/relay" || path.startsWith("/cli/relay/")) {
      const owner = path.startsWith("/cli/") ? await this.#user(request) : undefined;
      const relayed = await relayRoute(request, path, owner, shellOrigins(this.env)[0] ?? "", this.ctx.exports);
      if (relayed) return relayed;
    }
    // A webhook delivery to a LiveWorker (env.alto.webhookUrl()): no sign-in; the path's key names the LiveWorker.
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
      headers.delete("x-alto-call");
      headers.set("x-alto-hook", hook[3]);
      const kept = await storageDid(this.ctx.exports, did);
      return toRunner(
        () => appRunner(this.ctx.exports, kept, target),
        () => new Request("https://runner.invalid/_hook", { method: "POST", headers, body: request.body }),
        { whole: false },
      );
    }
    // Alto as the OAuth server for agents (workers/cloud/identity/oauth/routes.ts): the public endpoints need no
    // sign-in; the consent page's calls check it themselves.
    const oauth = await oauthRoute(request, path, {
      origin: shellOrigins(this.env)[0] ?? "",
      exports: this.ctx.exports,
      keys: () => platformKeys(this.ctx.exports),
      accounts: accountsMembership(this.env, log),
      discord: (u) => this.#discordAccess(u),
      fetchDoc: (u, max) => getPublicWith(this.env, u, max, 5000, false),
      ownHost: (h) => {
        const hostOf = (o: string | undefined) => {
          try {
            return o ? new URL(o).hostname : "";
          } catch {
            return "";
          }
        };
        return isPlatformHost(h) || shellOrigins(this.env).some((o) => hostOf(o) === h);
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
    // A live file has no owner: the link's key is the credential, so opening one takes no sign-in. Making one does (below).
    const file = await liveFileRoute(request, path, this.ctx.exports);
    if (file) return file;
    // Host-owned sign-in (oauth/sign-in.ts): the provider sends the person's browser back here with the code for an app's
    // file; it goes to that file's backend, which redeems it, only for the file's owner signed in here.
    const dbcr = request.method === "GET" ? dbcrRoute(path) : undefined;
    if (dbcr) return this.#dbcr(request, dbcr.app, dbcr.route);
    // An Agentbase host's own calls (agentbase.ts): its token is the credential, no person's sign-in.
    const host = await agentbaseHostRoute(request, path, this.ctx.exports, (user) => membershipNow(request, user, { exports: this.ctx.exports, accounts: accountsMembership(this.env, log), discord: (u) => this.#discordAccess(u), log }));
    if (host) return host;
    const person = await this.#person(request);
    const user = person?.sub;
    if (path === "/me" && request.method === "GET") {
      // Their handle (workers/cloud/identity/accounts/handles.ts), claimed from their email's local part the first time.
      return json({ user: user ?? null, ...(user ? { handle: await this.ctx.exports.Directory.getByName("all").claim(user, person!.handle) } : {}) });
    }
    if (path === "/files" && request.method === "POST") return user ? createLiveFile(request, this.ctx.exports) : fail("signed-out", SHARE_SIGNED_IN, 401);
    // People without an account (guest.ts): these, and an app token for their drafts. All else below is for who is signed in.
    if (path === "/guest" || path.startsWith("/guest/")) return guestRoute(request, path, user, this.env, this.ctx.exports);
    if (!user && path === "/token" && request.method === "POST" && request.headers.get(GUEST_HEADER)) {
      const { signing, verifying } = await platformKeys(this.ctx.exports);
      const known = await guestOf(request.headers.get(GUEST_HEADER), verifying);
      if (known) {
        if (await guestBusy(this.env, known.guest)) return fail("too-many", "Too many at once.", 429);
        const { app, jkt } = ((await jsonBody(request)) as { app?: unknown; jkt?: unknown } | null | undefined) ?? {};
        // Only while they have a draft of it: with none, and once an account has them, a cookie is good for nothing and runs out.
        if (typeof app !== "string" || !(await guestApp(this.ctx.exports, app)) || !isJkt(jkt) || !(await this.ctx.exports.Guest.getByName(known.guest).has(await storageDid(this.ctx.exports, app)))) return fail("signed-out", "Sign in with assistant-ui.", 401);
        return json(await guestToken(signing, known.guest, app, jkt), 200, known.old ? { [GUEST_SET_HEADER]: await guestCookie(signing, known.guest) } : {});
      }
    }
    if (!user) return fail("signed-out", "Sign in with assistant-ui.", 401);
    // The host a sign-in an app asks for goes to (?app=<DID>&flow=…, its /dbcr start's): the shell's question names it.
    if (path === "/sign-in-page" && request.method === "GET") {
      const q = new URL(request.url).searchParams;
      const ref = parseFileRef(q.get("flow"));
      const target = ref && parseTarget(`${API_PREFIX}actor/${ref.file}`);
      const app = q.get("app") ?? "";
      if (!target || target.kind !== "actor" || !parseDid(app)) return fail("bad-request", "Send app and flow.", 400);
      const host: string | undefined = await appRunner(this.ctx.exports, await storageDid(this.ctx.exports, app), target).oauthPage({ user, app, flow: ref!.nonce });
      return host ? json({ host }) : fail("not-found", "That sign-in ran out. Start it again.", 404);
    }
    if (path === "/error-reports" && request.method === "POST") return this.#errorReports(request);
    if (path === "/perf-reports" && request.method === "POST") return this.#perfReports(request);
    if (path === "/shell-timings" && request.method === "POST") return this.#shellTimings(request, user);
    // Whether the person may add an app by link (offers.ts).
    if (path === "/offers" && request.method === "GET") {
      const app = new URL(request.url).searchParams.get("app") ?? "";
      if (!parseDid(app)) return fail("bad-did", "Name the app by its DID.", 400);
      return (await isOffered(this.ctx.exports, user, app)) ? json({ offered: true }) : fail("not-offered", NOT_OFFERED, 403);
    }
    // What they keep here, and the most they may (person-storage.ts): their files, and apart, the builds they uploaded.
    if (path === "/storage" && request.method === "GET") {
      const theirs = this.ctx.exports.Workspace.getByName(user);
      const [files, builds] = await Promise.all([theirs.storage(user, "files"), theirs.storage(user, "builds").catch(() => undefined)]);
      return json({ ...files, builds });
    }
    if (path === "/me/handle" && request.method === "PUT") {
      const body = (await jsonBody(request)) as { handle?: unknown } | null;
      const r: { handle?: string; error?: { code: string; message: string; status: number } } = await this.ctx.exports.Directory.getByName("all").set(user, body?.handle);
      return r.error ? fail(r.error.code, r.error.message, r.error.status) : json({ handle: r.handle });
    }
    if (path === "/publish") return this.#publish(request, user);
    const who = /^\/people\/([^/]+)$/.exec(path);
    if (who && request.method === "GET") {
      // Invite by handle: the person it names, with what Alto shows of them. Never an email. ?past, for a person's page
      // (workers/dashboard/src/pages/person.tsx): one they had before too, answered with the one they have, if they made
      // that one public (handles.ts confirm) or ask themselves. To anyone else it is one nobody has.
      let handle: string;
      try {
        handle = cleanHandle(decodeURIComponent(who[1]));
      } catch {
        return fail("no-person", "No one has that handle.", 404);
      }
      const names = this.ctx.exports.Directory.getByName("all");
      const now: string | null | Refused = await names.userOf(handle, false, user);
      if (now && typeof now === "object") return fail(now.error.code, now.error.message, now.error.status);
      const holder: Holder | null = !now && new URL(request.url).searchParams.has("past") ? await names.holder(handle) : null;
      // A deleted account's last handle stands for itself there, and is nobody's here.
      const past = holder && holder.current !== handle && (holder.confirmed || holder.user === user) ? holder : null;
      const id = now ?? past?.user;
      if (!id) return fail("no-person", `No one has the handle @${handle}.`, 404);
      handle = past?.current ?? handle;
      const profile: Profile | null = await this.ctx.exports.Inbox.getByName(id).profile().catch(() => null);
      return json({ id, handle, ...(profile?.name ? { name: profile.name } : {}), ...(profile?.image ? { image: profile.image } : {}) });
    }
    // Mint (workers/cloud/apps/publishing/mint.ts), from its CLI on the person's device login: /cli/mint/call { op, input }, and
    // /cli/mint/deploy?app=&note=&store= with the bundle as the body, and /cli/mint/sign with an app's .wbn (a key Mint holds).
    // /cli/mint/sign-parts: the same for a build over the cap, in parts. /cli/mint/sign-secrets: a secrets upload's payload.
    if (path === "/cli/mint/call" || path === "/cli/mint/deploy" || path === "/cli/mint/sign" || path === "/cli/mint/sign-parts" || path === "/cli/mint/sign-secrets") return this.#mint(request, path, user);
    // A file's address: the page's, or a CLI's on its device login (the Board CLI's board attach).
    if ((path === "/path" || path === "/cli/path") && request.method === "GET") return this.#resolvePath(new URL(request.url).searchParams.get("p") ?? "", user);
    // The person's file tree (workers/cloud/files/drive/tree.ts): the page's, or a CLI's on their device login.
    const drive = path === "/drive" || path.startsWith("/drive/") ? path : path === "/cli/drive" || path.startsWith("/cli/drive/") ? path.slice(4) : undefined;
    if (drive) return this.#drive(request, drive, user);
    // Their Home, the same on all their devices (workers/cloud/files/drive/home-layout.ts), for the shell alone: POST /home sends a
    // device's changes and answers what changed since it read last; GET /home/watch hears {"t":"home"} as it changes, and
    // {"t":"say","text"}, Alto's own word on something they did (Drive say).
    if (path === "/home" && request.method === "POST") {
      const sent = homeWrites(await jsonBody(request), Date.now());
      if (!sent) return fail("bad-request", "Send { device, since, now, writes: [{ k, v, at }] }.", 400);
      // The page's sign-in may have changed since it wrote this down: another person's Home is never written.
      if (new URL(request.url).searchParams.get("as") !== user) return fail("other-user", "Someone else is signed in now.", 409);
      return json(await this.ctx.exports.Drive.getByName(user).home(sent.device, sent.since, sent.writes, sent.expect, sent.marks));
    }
    if (path === "/home/watch" && request.method === "GET") return this.ctx.exports.Drive.getByName(user).fetch(new Request("https://drive.internal/home", { headers: { upgrade: request.headers.get("upgrade") ?? "" } }));
    // /token: the shell's, per app, bound to the key its page names (`jkt`), so it stands only with that key's proof
    // for each request (routing.ts checkShell). /cli/token: the same for a CLI signed in by
    // device login (the dashboard worker sends it here only without an Origin);
    // its token says via: "cli", which AppEntry refuses from any browser.
    // A shell page loaded before Dec 18, 2026 names no key and gets a bearer. Remove that on Jan 14, 2027: refuse
    // /token without a key, and a shell's token without one in checkShell.
    if ((path === "/token" || path === "/cli/token") && request.method === "POST") {
      const body = (await jsonBody(request)) as { app?: unknown; url?: unknown; jkt?: unknown } | null;
      const cli = path === "/cli/token";
      const jkt = body?.jkt;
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
        ...(cli ? { via: "cli" as const } : isJkt(jkt) ? { jkt } : {}),
      });
      // What Alto last saw of this person, for LiveWorkers they are a member of but never opened.
      if (person!.name || person!.image) {
        await this.ctx.exports.Inbox.getByName(user).setProfile({ name: person!.name, image: person!.image }).catch(() => {});
      }
      if (cli) log("cli-token", { app });
      return json({ token, user, app, exp: claims.exp, expiresAt: claims.exp * 1000, lifetime: TOKEN_LIFETIME_S });
    }
    if (path === "/actors" && request.method === "GET") {
      // The user's LiveWorkers of every app and their Trash, with their folders and their agent sessions in Trash
      // (drive/list.ts). Home and opening a file wait for this answer: who is in the shared ones is /actors/people.
      const listed = await listFiles(this.ctx.exports, user, person!.handle);
      this.ctx.waitUntil(listed.logged);
      if (new URL(request.url).searchParams.has("parts")) return filesAsTheyCome(listed);
      // Whole, for a shell page loaded before Dec 24, 2026. Remove that on Jan 24, 2027.
      const { apps: _, dids: _d, ...head } = listed.head;
      const all = await Promise.all(listed.parts);
      if (all.some((p) => "silent" in p)) return fail("unavailable", "The Alto cloud didn't answer. Try again.", 503);
      return json({ ...head, files: all.flatMap((p) => ("files" in p ? p.files : [])), trash: all.flatMap((p) => ("files" in p ? p.trash : [])) });
    }
    // Who is in each of the user's shared files, by the file's id: Browse alone asks (drive/people.ts).
    if (path === "/actors/people" && request.method === "GET") return json({ files: await filePeople(this.ctx.exports, user, request.headers) });
    // A change made under one account (the shell's grant outbox names it, ?as=) never lands in another's.
    const as = new URL(request.url).searchParams.get("as");
    if (as !== null && as !== user) return fail("other-user", "Someone else is signed in here now. This change waits for its own account.", 409);
    // Agent sessions (agent-session.ts): the Agents page's, or alto session on the CLI's device login.
    // agentbase login: this person's machine becomes one of their Agentbase hosts (agentbase.ts), on their device login.
    if (path === "/cli/agentbase/hosts" && request.method === "POST") return registerHost(this.env, user, this.ctx.exports, (await jsonBody(request)) as { name?: unknown; platform?: unknown } | null);
    if (path === "/agents" || path.startsWith("/agents/") || path === "/cli/agents" || path.startsWith("/cli/agents/")) {
      return agentsRoute(request, path.startsWith("/cli/") ? path.slice(4) : path, user, path.startsWith("/cli/"), {
        origin: shellOrigins(this.env)[0] ?? "",
        exports: this.ctx.exports,
        env: this.env,
        signedOut: async () => {
          const { sid, iat } = claimsIn((request.headers.get("authorization") ?? "").replace(/^\S+ /, ""));
          return !!sid && (await this.#dbatStore(user).isSignedOut(sid, iat));
        },
      });
    }
    if (path === "/ai" || path.startsWith("/ai/")) return aiRoute(request, path, user, this.env, this.ctx.exports, (p) => this.ctx.waitUntil(p));
    // The other shells this person let open their apps with this account (/dbat/signin's Allow): GET lists them, DELETE { origin } takes one back.
    if (path === "/shells" && request.method === "GET") return json({ shells: await this.#dbatStore(user).shells() });
    if (path === "/shells" && request.method === "DELETE") {
      const origin = ((await jsonBody(request)) as { origin?: unknown } | null)?.origin;
      if (typeof origin !== "string") return fail("bad-request", "Send { origin }.", 400);
      await this.#dbatStore(user).unapprove(origin);
      return json({ removed: origin });
    }
    // An admin of Alto's changes for someone else (admin-changes.ts).
    if (/^(\/cli)?\/admin\//.test(path)) return adminRoute(request, path, user, this.env, this.ctx.exports);
    if (path === "/assistant-files") {
      if (!named(this.env.ALTO_ASSISTANT_FILES, user)) return fail("unavailable", "This isn't switched on.", 403);
      return assistantFilesRoute(request, user, this.ctx.exports, () => objectBody(request, 4096));
    }
    if (path === "/roles") return rolesRoute(request, user, this.env, this.ctx.exports);
    if (path === "/connections" || path.startsWith("/connections/")) return connectionsRoute(request, path, user, this.env, this.ctx.exports);
    if (path === "/push" || path.startsWith("/push/")) return pushRoute(request, path, user, this.env, this.ctx.exports);
    if (path === "/notifications" && request.method === "GET") {
      const inbox = this.ctx.exports.Inbox.getByName(user);
      const [list, read] = await Promise.all([inbox.list() as Promise<{ app: string; path?: string }[]>, inbox.noticesRead()]);
      return json({ notifications: await this.#newest(list), read });
    }
    // They looked at their notices: none up to `at` is new to them.
    if (path === "/notifications/read" && request.method === "POST") {
      const at = ((await jsonBody(request)) as { at?: unknown } | null)?.at;
      if (typeof at !== "number" || !Number.isFinite(at)) return fail("bad-request", "Send { at }.", 400);
      // Never past now, which would hide what is still to come.
      return json({ read: await this.ctx.exports.Inbox.getByName(user).noticesRead(Math.min(at, Date.now())) });
    }
    // They put one away (Inbox dismissNotice).
    if (path === "/notifications" && request.method === "DELETE") {
      const n = (await jsonBody(request)) as { key?: unknown; app?: unknown; at?: unknown; held?: unknown } | null;
      if (typeof n?.app !== "string" || typeof n.at !== "number" || (n.key !== undefined && typeof n.key !== "string")) return fail("bad-request", "Send { app, at, key, held }.", 400);
      // Kept under the DID the app had then (did-alias.ts), listed by its newest.
      await this.ctx.exports.Inbox.getByName(user).dismissNotice({ app: await storageDid(this.ctx.exports, n.app), at: n.at, key: n.key, held: n.held === true });
      return json({ ok: true });
    }
    if (path === "/hand-overs" || path.startsWith("/hand-overs/")) return handOverRoute(request, path, user, this.env, this.ctx.exports);
    // Shares waiting on this person (AppRunner #sendInvite): GET lists them, POST { app, id, accept } answers one.
    if (path === "/invites" && request.method === "GET") {
      return json({ invites: await this.#newest((await this.ctx.exports.Inbox.getByName(user).invites()) as { app: string }[]) });
    }
    if (path === "/invites" && request.method === "POST") {
      const body = (await jsonBody(request)) as { app?: unknown; id?: unknown; accept?: unknown } | null;
      const app = typeof body?.app === "string" ? body.app : "";
      const ref = typeof body?.id === "string" ? parseLiveWorkerId(body.id) : null;
      if (!parseDid(app) || !ref || ref.host !== "cloud" || typeof body?.accept !== "boolean") return fail("bad-request", "Send { app, id, accept }.", 400);
      // The DID the invite is kept under (did-alias.ts): an app that moved is listed by its newest.
      const kept = await storageDid(this.ctx.exports, app);
      const runner = appRunner(this.ctx.exports, kept, { className: ref.name, name: ref.key });
      const r: { ok: true } | { error: string; message: string; status: number } = await runner.platformAnswerInvite(user, body.accept);
      // Gone at the file (withdrawn, expired, deleted): gone from their Home too.
      if ("error" in r) {
        if (r.error === "no-invite") await this.ctx.exports.Inbox.getByName(user).removeInvite(kept, body.id as string);
        return fail(r.error, r.message, r.status);
      }
      return json({ ok: true });
    }
    return fail("not-found", "Not found", 404);
  }
}
