// The shell's end of an app's port (packages/sdk). An app's own data never comes here: backend.fetch's data
// calls and backend.connect go straight from the app's origin to the host they reach, with the app's own token
// (DBAT: @alto-os/sdk's ownCall, and workers/dashboard/app-direct.ts on the cloud's side). What the port carries:
//
//   - Alto's controls (@alto-os/sdk's controlCall): /actors and /trash, a file's _info, _members, _profiles,
//     _upgrade, _invite and _join, and what only the shell does (shellOnlyCall). They go to
//     /api/cloud/app/v1/<path> on this origin with the app's token and its running build, which the shell adds
//     itself, or to the host a file is on (the LiveWorker router, src/lib/live-workers/hosts.ts, which also picks a
//     new file's host). The frame never sees that token.
//   - "seen": what one of the app's own calls answered (its status, the role it says, an AI call refused), for the
//     shell's notices; an AI refusal is checked with the cloud (aiRefusedSince), never taken on the app's word.
//   - Data calls and sockets from an app built on @assistant-ui/appos 0.0.34 or older, before the direct calls, relayed as
//     before (doSocket, deprecated: removed Jan 14, 2027).
//
// The direct calls get only the build they name from the shell (uploadedBuild, sandbox.ts's alto:dbat-build).
import type { InstalledApp } from "./apps";
import { CloudError, dropCloudTreeCache, liveWorkerLink, appProof, appToken, ensureUploaded, forgetUploaded, loadAccount, type LazyBundle } from "./cloud";
import { noAnswer, readRefusal } from "./cloud-refusal";
import { unpressed } from "./first-open";
import { bundleHash } from "./swbn/verify";
import { appBytes, isHosted } from "./hosted";
import { CLOUD, isRole, parseLiveWorkerId, type Role } from "./live-workers/model";
import { createLiveWorker, listOnHosts, liveWorkerHosts, routeLiveWorker, type LiveWorkerEntry, type LiveWorkerList, type CloudSide } from "./live-workers/hosts";
import { deviceId } from "./account-resource";
import { AI_REFUSED_HEADER, AI_SINCE_HEADER, DEVICE_HEADER, ROLE_CAP_HEADER, ROLE_CAP_PARAM, ROLE_HEADER, SHELL_CALL_HEADER, isPlatformHeader } from "./cloud-headers";
import { noteHostApps, rememberHome } from "./live-files";
import { innerBundle } from "./swbn/integrity";
import { shellOnlyCall } from "./shell-calls";
import { controlCall } from "../../../../packages/sdk/src/dbat";
import { readManifest } from "./swbn/manifest";
import type { McpEvent, McpListing, McpTool } from "./swbn/mcp-listing";

/** What the bridge needs to know about the app on the other end. */
export interface BackendApp {
  did: string;
  /** The app's name (a new cloud file is named after it). */
  name?: string;
  version?: string;
  build?: number;
  /** A link brought it, and the person hasn't pressed in it yet (first-open.ts). */
  unpressed?: true;
  /** The person added it themselves (first-open.ts): their yes to its knowing who they are (tellAgreed). */
  added?: true;
  /** Its build lists hosts its backend may reach (alto.network). */
  network?: true;
  /** The signed bundle; empty for an app its host serves (`hosted` then names it). */
  bundle: ArrayBuffer;
  /** An app its host serves (src/lib/hosted.ts): its build's hash, and its bytes only when a host must be sent them. */
  hosted?: LazyBundle & { declares: boolean };
}

/** The app's build as hosts name it. */
const hashOf = (app: BackendApp) => (app.hosted ? Promise.resolve(app.hosted.hash) : bundleHash(app.bundle));
/** What the cloud is sent to hold this build: the bundle, or how to get it. */
const uploadOf = (app: BackendApp) => app.hosted ?? app.bundle;

const BASE = "/api/cloud/app/v1";
const MAX_BODY = 1024 * 1024;
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
/** Headers a frame may not set: credentials, identity, hop-by-hop, fetch metadata. */
const DROPPED = /^(authorization|dpop|cookie|origin|referer|host|connection|content-length|transfer-encoding|upgrade|keep-alive|te|trailer|expect|sec-.*|proxy-.*)$/i;

/**
 * The URL a backend path goes to, or undefined if it leaves the app's
 * backend namespace (after dot segments and %2e are resolved).
 */
function backendUrl(path: unknown): URL | undefined {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.length > 4096) return undefined;
  if (/[\\\u0000-\u001f]/.test(path)) return undefined;
  let url: URL;
  try {
    url = new URL(BASE + path, location.origin);
  } catch {
    return undefined;
  }
  if (url.origin !== location.origin || !url.pathname.startsWith(`${BASE}/`)) return undefined;
  return url;
}

/** A backend path as the URL resolves it (dot segments gone): what is checked, and what goes on. */
const pathOf = (url: URL) => url.pathname.slice(BASE.length) + url.search;

type Message =
  | { op: "fetch"; id: number; method: string; path: string; headers: [string, string][]; body?: ArrayBuffer }
  | { op: "abort"; id: number }
  /** @deprecated The socket relay, for apps on @assistant-ui/appos 0.0.34 and older; removed Jan 14, 2027 (doSocket). */
  | { op: "ws"; id: number; path: string; protocols: string[] }
  | { op: "ws-send"; id: number; data: string | ArrayBuffer }
  | { op: "ws-close"; id: number; code?: number; reason?: string }
  /** One of the app's own calls, made straight to its host (@alto-os/sdk ownCall): what its answer said. */
  | { op: "seen"; id?: undefined; path: string; status: number; error?: string; "x-alto-role"?: string; "x-alto-ai-refused"?: string; "x-alto-ai-since"?: string };

async function checkSignedIn() {
  const acct = await loadAccount();
  if (acct.status === "unavailable" && acct.unreachable) throw new CloudError("unreachable", "Alto can't reach your account right now.");
  // This Alto has no cloud at all (no sign-in configured): an app's server runs in its page, as outside Alto.
  if (acct.status === "unavailable") throw new CloudError("no-cloud", "The Alto cloud is not available here.");
  if (acct.status !== "signed-in") throw new CloudError("signed-out", "Sign in to Alto first.");
}

async function token(did: string, fresh = false) {
  await checkSignedIn();
  return (await appToken(did, fresh)).token;
}

/** The app's token and its key's proof for one request, `method` to `url`: a proof is good once, so each try signs its own. */
async function signed(did: string, method: string, url: URL, fresh = false) {
  await checkSignedIn();
  const t = await appToken(did, fresh);
  return { bearer: t.token, proof: await appProof(t, method, url) };
}

const jsonError = (status: number, error: string, message: string) =>
  new Response(JSON.stringify({ error, message }), { status, headers: { "content-type": "application/json" } });

async function clientHeaders(app: BackendApp, h: Headers) {
  h.set("x-alto-client-version", encodeURIComponent(app.version ?? "0"));
  if (app.build !== undefined) h.set("x-alto-client-build", String(app.build));
  h.set("x-alto-client-hash", await hashOf(app));
  h.set(DEVICE_HEADER, deviceId());
}

/** Sends one handle request to the cloud with the app's token and build. */
async function sendToCloud(app: BackendApp, url: URL, method: string, headers: Headers, body: ArrayBuffer | undefined, signal: AbortSignal) {
  const h = new Headers(headers);
  await clientHeaders(app, h);
  const go = async (fresh = false) => {
    const { bearer, proof } = await signed(app.did, method, url, fresh);
    h.set("authorization", `Bearer ${bearer}`);
    h.set("dpop", proof);
    return fetch(url, { method, headers: h, body, credentials: "omit", cache: "no-store", redirect: "manual", signal });
  };
  try {
    // Signed out: say so before uploading the bundle for nothing; signed in, mint the token and check the bundle in parallel.
    await checkSignedIn();
    const needsUpload =
      !(method === "GET" && /^\/(actors|trash)$/.test(url.pathname.slice(BASE.length))) && !shellOnlyCall(url.pathname.slice(BASE.length), method);
    const [, hash] = await Promise.all([
      token(app.did, false),
      needsUpload ? ensureUploaded(app.did, uploadOf(app)) : Promise.resolve(""),
      app.added && tellAgreed(app),
    ]);
    let res = await go();
    // The cloud lost the bundle since it was checked (the memo in ensureUploaded): send it again, once.
    if (res.status === 409 && hash && (await res.clone().json().catch(() => null))?.error === "bundle-unknown") {
      forgetUploaded(app.did, hash);
      await ensureUploaded(app.did, uploadOf(app));
      res = await go();
    }
    // An expired or rotated token: once more with a new one.
    return res.status === 401 ? await go(true) : res;
  } catch (e) {
    if (signal.aborted) throw e;
    if (e instanceof CloudError) return jsonError(e.code === "signed-out" ? 401 : 503, e.code, e.message);
    return jsonError(503, "cloud-unavailable", e instanceof TypeError ? noAnswer() : String(e));
  }
}

const declaredCache = new WeakMap<ArrayBuffer, boolean>();
/** Whether the app's manifest declares alto.actors. */
const declares = (app: BackendApp) => app.hosted?.declares ?? declaresLiveWorkers(app.bundle);

/** Whether a bundle's manifest declares alto.actors (read once per bundle). */
function declaresLiveWorkers(bundle: ArrayBuffer): boolean {
  let v = declaredCache.get(bundle);
  if (v === undefined) {
    try {
      const m = readManifest(innerBundle(new Uint8Array(bundle)));
      v = m.backend !== undefined || m.backendError !== undefined;
    } catch {
      v = true; // Unreadable: let the cloud say what's wrong.
    }
    declaredCache.set(bundle, v);
  }
  return v;
}

/** The cloud as the LiveWorker router sees it, for one app. */
function cloudSide(app: BackendApp): CloudSide {
  return {
    fetch: (path, init) =>
      sendToCloud(app, backendUrl(path)!, init.method, init.headers ?? new Headers(), init.body, init.signal ?? new AbortController().signal),
    signedIn: async () => (await loadAccount()).status === "signed-in",
    declared: async () => declares(app),
    link: async (id) => liveWorkerLink(app.did, id, await hashOf(app)),
  };
}

/**
 * The build an app's own calls to the cloud name (backend.fetch(): x-alto-client-hash), held by the cloud first: the
 * bundle goes up only if the cloud doesn't have it. `again`: the cloud said it lost it, so it goes up once more.
 */
export async function uploadedBuild(app: BackendApp, again = false): Promise<string> {
  await checkSignedIn();
  if (again) forgetUploaded(app.did, await hashOf(app));
  const [hash] = await Promise.all([ensureUploaded(app.did, uploadOf(app)), app.added && tellAgreed(app)]);
  await allowBuildNetwork(app, hash);
  return hash;
}

/** What was told of `agree` here, by account and app: once is enough, the cloud keeps it. */
const agreedTold = new Map<string, Promise<boolean>>();
/** How long an app's first call waits for tellAgreed. */
const AGREED_WAIT_MS = 5_000;

/**
 * Tells the cloud the person said yes to the app knowing who they are (workers/cloud/people.ts): they added it, or, with
 * `file`, pressed in one of its files someone shared with them. Once per account and app on this device.
 */
export async function tellAgreed(app: BackendApp, file?: string): Promise<void> {
  const acct = await loadAccount();
  if (acct.status !== "signed-in") return;
  const key = `alto:agreed:${acct.user.id}:${app.did}`;
  try {
    if (localStorage.getItem(key)) return;
  } catch {
    // Storage blocked: told again next time.
  }
  let told = agreedTold.get(key);
  if (!told) {
    const url = new URL(`${BASE}/agree`, location.origin);
    if (file) url.searchParams.set("file", file);
    told = signed(app.did, "POST", url)
      .then(({ bearer, proof }) => fetch(url, { method: "POST", headers: { authorization: `Bearer ${bearer}`, dpop: proof }, credentials: "omit", cache: "no-store", redirect: "manual" }))
      .then(async (res) => res.ok && ((await res.json()) as { agreed?: boolean }).agreed === true)
      .catch(() => false);
    agreedTold.set(key, told);
    void told.then((ok) => {
      if (!ok) return agreedTold.delete(key);
      try {
        localStorage.setItem(key, "1");
      } catch {
        // Storage blocked: this page's own note stands.
      }
    });
  }
  await Promise.race([told, new Promise((done) => setTimeout(done, AGREED_WAIT_MS))]);
}

/** The builds whose network the cloud hasn't taken yet, by `${did} ${hash}`: each keeps trying (allowBuildNetwork). */
const networkTries = new Map<string, Promise<boolean>>();
/** Those it has taken since this page loaded. */
const networkTaken = new Set<string>();

/**
 * Tells the cloud this build runs here (POST /network): the build installed on this device is one the person allowed
 * (updates.ts holds one that adds hosts till they do), and the cloud runs the app's server for the app's own calls
 * only within what they allowed (workers/cloud/server-network.ts). Waits for the first try; one that fails keeps
 * trying in the background (the app keeps the build it was handed and doesn't ask again), and a later ask for the
 * same build joins it.
 */
async function allowBuildNetwork(app: BackendApp, hash: string): Promise<void> {
  const key = `${app.did} ${hash}`;
  // Brought by a link and not pressed yet (first-open.ts): its hosts wait, as an update's that adds some do.
  if (app.unpressed || networkTaken.has(key)) return;
  let tries = networkTries.get(key);
  if (!tries) {
    const once = () =>
      sendToCloud(app, new URL(`${BASE}/network`, location.origin), "POST", new Headers(), undefined, AbortSignal.timeout(15_000)).then(
        (res) => res.ok,
        () => false,
      );
    const first = once();
    tries = first;
    networkTries.set(key, first);
    void first.then(async (ok) => {
      for (let wait = 5_000; !ok; wait = Math.min(wait * 2, 300_000)) {
        await new Promise((done) => setTimeout(done, wait));
        ok = await once();
      }
      networkTaken.add(key);
      networkTries.delete(key);
    });
  }
  await tries;
}

/** The app as the backend handle sees it. */
export const backendApp = (
  app: Pick<InstalledApp, "bundleId" | "name" | "version" | "build" | "bundle" | "network" | "bundleUrl" | "bundleHash" | "manifest" | "fromLink">,
): BackendApp => ({
  did: app.bundleId,
  ...(unpressed(app) ? { unpressed: true as const } : {}),
  ...(app.fromLink ? {} : { added: true as const }),
  ...(app.name ? { name: app.name } : {}),
  version: app.version,
  build: app.build,
  ...(app.network?.length ? { network: true as const } : {}),
  bundle: app.bundle,
  ...(isHosted(app) &&
    app.bundleHash && {
      hosted: {
        hash: app.bundleHash,
        load: () => appBytes(app),
        url: app.bundleUrl,
        declares: app.manifest?.backend !== undefined || app.manifest?.backendError !== undefined,
      },
    }),
});

const WARM_INFO_TTL_MS = 4_000;
interface BufferedInfo {
  status: number;
  statusText: string;
  headers: [string, string][];
  body: ArrayBuffer;
}
interface WarmedInfoEntry {
  at: number;
  actor: string;
  taken?: boolean;
  dropped?: boolean;
  promise: Promise<BufferedInfo | undefined>;
}
const warmedInfo = new Map<string, WarmedInfoEntry>();

function pruneWarmedInfo(now = Date.now()) {
  for (const [k, v] of warmedInfo) if (now - v.at >= WARM_INFO_TTL_MS) warmedInfo.delete(k);
}

function dropWarmedInfo(actor: string) {
  for (const [k, v] of warmedInfo) {
    if (v.actor === actor) {
      v.dropped = true;
      warmedInfo.delete(k);
    }
  }
}

async function warmInfoKey(app: BackendApp, path: string): Promise<string | undefined> {
  const acct = declares(app) ? await loadAccount() : undefined;
  const userKey = acct?.status === "signed-in" ? acct.user.id : "";
  const hash = await hashOf(app).catch(() => undefined);
  if (!hash) return undefined;
  return `${userKey}\0${app.did}\0${app.version ?? "0"}\0${app.build ?? ""}\0${hash}\0${path}`;
}

async function takeWarmedInfo(app: BackendApp, path: string): Promise<Response | undefined> {
  if (!/^\/actor\/[^/?]+\/_info$/.test(path)) return undefined;
  pruneWarmedInfo();
  if (!warmedInfo.size) return undefined;
  const key = await warmInfoKey(app, path);
  const hit = key ? warmedInfo.get(key) : undefined;
  if (!key || !hit || hit.taken || hit.dropped) return undefined;
  hit.taken = true;
  if (Date.now() - hit.at >= WARM_INFO_TTL_MS) {
    warmedInfo.delete(key);
    return undefined;
  }
  const buffered = await hit.promise;
  warmedInfo.delete(key);
  if (hit.dropped || !buffered) return undefined;
  return new Response(buffered.body, { status: buffered.status, statusText: buffered.statusText, headers: buffered.headers });
}

/**
 * Pre-warms the signed-in person's app token, cloud bundle check, and open file's LiveWorker `_info` read (waking its
 * Durable Object) in parallel while the app's frame boots.
 */
export function warmBackend(app: BackendApp, actors: readonly string[] = []): void {
  const hasHosts = liveWorkerHosts().length > 0;
  if (!declares(app) && !hasHosts) return;
  void loadAccount().then(async (acct) => {
    const signedIn = acct.status === "signed-in";
    if (declares(app) && signedIn) {
      void appToken(app.did).catch(() => {});
      void ensureUploaded(app.did, uploadOf(app)).catch(() => {});
    }
    for (const actor of actors.slice(0, 4)) {
      const parsed = parseLiveWorkerId(actor);
      if (!parsed || (parsed.host === "cloud" && (!declares(app) || !signedIn))) continue;
      const path = `/actor/${encodeURIComponent(actor)}/_info`;
      const url = backendUrl(path);
      if (!url) continue;
      const key = await warmInfoKey(app, path);
      if (!key) continue;
      pruneWarmedInfo();
      const existing = warmedInfo.get(key);
      if (existing && Date.now() - existing.at < WARM_INFO_TTL_MS) continue;
      const entry: WarmedInfoEntry = {
        at: Date.now(),
        actor,
        promise: Promise.resolve(undefined),
      };
      entry.promise = (async () => {
        const res =
          (await routeLiveWorker(app, { method: "GET", path, headers: new Headers() }, cloudSide(app)).catch(() => undefined)) ??
          (await sendToCloud(app, url, "GET", new Headers(), undefined, new AbortController().signal).catch(() => undefined));
        if (!res?.ok) return undefined;
        const body = await res.arrayBuffer().catch(() => undefined);
        if (!body) return undefined;
        return { status: res.status, statusText: res.statusText, headers: [...res.headers], body };
      })();
      warmedInfo.set(key, entry);
    }
  });
}

const LIVE_WORKERS_TTL_MS = 5_000;
/** How long the cloud may take to say which files an app has: twice a host's own (host-client.ts), as a signed-in read is sent twice. */
const CLOUD_LIST_MS = 20_000;
/** Each host's own answer for an app, by host and app (the cloud's by person too): one that didn't answer isn't kept, and the others' are. */
const cachedLiveWorkers = new Map<string, { at: number; entries: LiveWorkerEntry[] }>();
const pendingLiveWorkers = new Map<string, Promise<LiveWorkerEntry[] | undefined>>();

/** After the person's own change to one of the app's files: its list is read again, and a list in flight isn't kept. */
export function dropLiveWorkersCache(did: string) {
  dropCloudTreeCache();
  for (const key of [...cachedLiveWorkers.keys(), ...pendingLiveWorkers.keys()]) {
    if (key.endsWith(`\0${did}`)) {
      cachedLiveWorkers.delete(key);
      pendingLiveWorkers.delete(key);
    }
  }
}

/** One host's LiveWorkers of an app; undefined when it didn't answer, so what is there isn't known. */
export interface HostList {
  host: string;
  entries: Promise<LiveWorkerEntry[] | undefined>;
}

/**
 * The user's LiveWorkers of this app, each host's as it answers: the cloud's first. `hosts`: the ones to ask besides the
 * cloud. The home file each names is remembered on this device (live-files.ts rememberHome).
 */
export function liveWorkersByHost(app: BackendApp, hosts = liveWorkerHosts()): HostList[] {
  const said = async (host: string, entries: LiveWorkerEntry[]) => {
    await rememberHome(app.did, host, entries.find((e) => e.home)?.id).catch(() => {});
    if (host !== CLOUD) await noteHostApps(host, { did: app.did, any: entries.length > 0 }).catch(() => {});
    return entries;
  };
  const cloud = async () => {
    if (!declares(app)) return [];
    const acct = await loadAccount();
    // Whether the person is signed in couldn't be read: what is there isn't known either.
    if (acct.status !== "signed-in") return acct.status === "unavailable" && acct.unreachable ? undefined : [];
    return kept(`${acct.user.id}\0${CLOUD}\0${app.did}`, async () => {
      const listed = await listOnHosts(app, cloudSide(app), [], AbortSignal.timeout(CLOUD_LIST_MS)).catch(() => undefined);
      return listed && "entries" in listed && !listed.missing.length ? said(CLOUD, listed.entries) : undefined;
    });
  };
  return [
    { host: CLOUD, entries: cloud() },
    ...hosts.map((h) => ({ host: h.id, entries: kept(`${h.id}\0${app.did}`, () => h.list(app).then((entries) => said(h.id, entries), () => undefined)) })),
  ];
}

/** A host's answer for an app, from the last few seconds or one on its way, else asked now. */
async function kept(key: string, ask: () => Promise<LiveWorkerEntry[] | undefined>): Promise<LiveWorkerEntry[] | undefined> {
  const hit = cachedLiveWorkers.get(key);
  if (hit && Date.now() - hit.at < LIVE_WORKERS_TTL_MS) return hit.entries.slice();
  let run = pendingLiveWorkers.get(key);
  if (!run) {
    const mine: Promise<LiveWorkerEntry[] | undefined> = ask()
      .then((entries) => {
        // Only an answer nothing changed under: a drop while it ran forgot it.
        if (entries && pendingLiveWorkers.get(key) === mine) cachedLiveWorkers.set(key, { at: Date.now(), entries });
        return entries;
      })
      .finally(() => {
        if (pendingLiveWorkers.get(key) === mine) pendingLiveWorkers.delete(key);
      });
    pendingLiveWorkers.set(key, (run = mine));
  }
  return (await run)?.slice();
}

/** The user's LiveWorkers of this app on every host, once each has answered or been given up on. `hosts`: the ones to ask besides the cloud. */
export async function listLiveWorkers(app: BackendApp, hosts = liveWorkerHosts()): Promise<LiveWorkerList> {
  const all = await Promise.all(liveWorkersByHost(app, hosts).map(async (h) => ({ host: h.host, entries: await h.entries })));
  return { entries: all.flatMap((h) => h.entries ?? []), missing: all.filter((h) => !h.entries).map((h) => h.host) };
}

/**
 * Home's own calls on a LiveWorker (Delete, Restore, Delete now), its Trash, opening it to the web (Alto's
 * prompt, App info, Files; src/lib/open-web.ts) and giving it room (src/lib/storage.ts): never an app frame's.
 */
export type ShellCall = "_delete" | "_restore";
/**
 * Who a file is shared with grows by the person's choice in Alto's Share sheet, never an app's (Simon, Dec 12): an
 * app frame's call to add members or make links (`_members` POST, `_links`, `_invite`) is refused and opens the Share
 * sheet instead, so an app built on an older SDK (alto.share() through _invite) still gets the person there. Its
 * LiveWorker id, else undefined.
 */
const shareCallOf = (path: string) => /^\/actor\/([^/?]+)\/_(?:members|links|invite)(?:[/?]|$)/.exec(path)?.[1];

/**
 * The share links the person confirmed joining in the shell (ShareOpen), by LiveWorker id: the app's own `_join`
 * with that key (liveWorkers.launched()) is answered here as joined; any other `_join` from a frame is refused.
 */
const shellJoins = new Map<string, string>();
export function noteShellJoin(liveWorker: string, key: string): void {
  shellJoins.set(liveWorker, key);
}
/**
 * Whether a frame's `_join` is done already: the shell made it with the same key, or the person is on the file anyway
 * (a relaunch after a reload, its _info answers). It never joins anyone.
 */
async function joinedByShell(app: BackendApp, path: string, method: string, body: ArrayBuffer | undefined): Promise<boolean> {
  const id = /^\/actor\/([^/?]+)\/_join$/.exec(path)?.[1];
  if (!id || method !== "POST") return false;
  try {
    const key = body && (JSON.parse(new TextDecoder().decode(body)) as { key?: unknown }).key;
    if (typeof key === "string" && shellJoins.get(decodeURIComponent(id)) === key) return true;
  } catch {
    /* not JSON: asked below */
  }
  return (await actorCall(app, decodeURIComponent(id), "_info", "GET").catch(() => undefined))?.ok === true;
}

/**
 * A JSON call the shell makes to one LiveWorker (`/actor/<id>/<call>`), on the host its id names. `accept`: what the
 * answer may be, for a call whose answer isn't plain JSON (a file's MCP server's).
 */
async function actorCall(app: BackendApp, id: string, call: string, method: string, body?: unknown, signal?: AbortSignal, accept?: string, more?: Record<string, string>): Promise<Response> {
  const path = `/actor/${id}/${call}`;
  const req = {
    method,
    path,
    headers: new Headers({ [SHELL_CALL_HEADER]: "1", ...(body === undefined ? {} : { "content-type": "application/json" }), ...(accept && { accept }), ...more }),
    ...(body === undefined ? {} : { body: new TextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer }),
    ...(signal && { signal }),
  };
  const side = cloudSide(app);
  return (await routeLiveWorker(app, req, side)) ?? (await side.fetch(path, req));
}

/** The build the backend of `app`'s file `id` runs, as its host says; undefined when it doesn't. */
export async function runningBuild(app: BackendApp, id: string): Promise<{ version: string; build?: number } | undefined> {
  const res = await actorCall(app, id, "_info", "GET");
  if (!res.ok) return undefined;
  const { running } = (await res.json()) as { running?: { version?: unknown; build?: unknown } };
  return typeof running?.version === "string" ? { version: running.version, ...(typeof running.build === "number" && { build: running.build }) } : undefined;
}

/** One JSON-RPC list call on a file's MCP server (alto.mcp, its /mcp): its result, from a JSON or an SSE answer. */
async function mcpList<T>(app: BackendApp, id: string, method: "tools/list" | "events/list", signal: AbortSignal): Promise<T> {
  const res = await actorCall(app, id, "mcp", "POST", { jsonrpc: "2.0", id: 1, method, params: {} }, signal, "application/json, text/event-stream");
  const text = await res.text();
  // A Streamable HTTP server may answer one message as an SSE stream: its first data line is the answer.
  const data = res.headers.get("content-type")?.includes("text/event-stream") ? /^data: ?(.*)$/m.exec(text)?.[1] ?? "" : text;
  type Answer = { result?: T; error?: { message?: string }; message?: string };
  let out: Answer | null = null;
  try {
    out = JSON.parse(data) as Answer;
  } catch {
    /* not JSON: refused below */
  }
  if (!res.ok || !out?.result) throw new CloudError("mcp", out?.error?.message ?? out?.message ?? `The host answered ${res.status}.`);
  return out.result;
}

/**
 * What a file's MCP server offers agents, for App info: its tools and the events it emits. Read-only: it lists and
 * calls nothing. Listing starts the file on its host. A server with no events (an older statewire) lists none.
 */
export async function mcpListing(app: BackendApp, id: string): Promise<McpListing> {
  const signal = AbortSignal.timeout(15_000);
  const [tools, events] = await Promise.all([
    mcpList<{ tools?: McpTool[] }>(app, id, "tools/list", signal),
    mcpList<{ events?: McpEvent[] }>(app, id, "events/list", signal).catch(() => ({ events: [] })),
  ]);
  return { tools: tools.tools ?? [], events: events.events ?? [] };
}

/** The MCP revision whose subscriptions/listen tells a client its server's tools changed. */
const LISTEN_REVISION = "2026-07-28";

/**
 * Calls `changed` each time a file's MCP server says its tools changed (subscriptions/listen, notifications/tools/
 * list_changed), until `signal` aborts or the server ends the stream (a restart, a new build). Throws when it won't
 * listen: a server from before the 2026-07-28 revision, or a host that refuses.
 */
export async function mcpToolsChanged(app: BackendApp, id: string, changed: () => void, signal: AbortSignal): Promise<void> {
  const res = await actorCall(
    app,
    id,
    "mcp",
    "POST",
    {
      jsonrpc: "2.0",
      id: 1,
      method: "subscriptions/listen",
      params: {
        notifications: { toolsListChanged: true },
        _meta: { "io.modelcontextprotocol/protocolVersion": LISTEN_REVISION, "io.modelcontextprotocol/clientCapabilities": {} },
      },
    },
    signal,
    "application/json, text/event-stream",
    { "mcp-method": "subscriptions/listen", "mcp-protocol-version": LISTEN_REVISION },
  );
  if (!res.ok || !res.body || !res.headers.get("content-type")?.includes("text/event-stream")) {
    await res.body?.cancel().catch(() => {});
    throw new CloudError("mcp", `The file's server won't say when its tools change (${res.status}).`);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += value;
      const messages = buffer.split(/\r?\n\r?\n/);
      buffer = messages.pop() ?? "";
      for (const message of messages) {
        const data = message.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
        try {
          if ((JSON.parse(data) as { method?: unknown }).method === "notifications/tools/list_changed") changed();
        } catch {
          // A keepalive, or not JSON: nothing changed.
        }
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

/** A host's refusal, as a CloudError: its JSON error, else its status. */
function refusal(res: Response, out: { error?: string; message?: string } | null): CloudError {
  return new CloudError(out?.error ?? "error", out?.message ?? `Something went wrong (${res.status}). Try again.`);
}

/** A shell call on one LiveWorker, on the host its id names. Throws the host's refusal, as a CloudError. */
export async function liveWorkerCall(app: BackendApp, id: string, call: ShellCall, body?: unknown): Promise<void> {
  dropWarmedInfo(id);
  const res = await actorCall(app, id, call, "POST", body ?? {});
  if (!res.ok) throw refusal(res, await res.json().catch(() => null));
  dropLiveWorkersCache(app.did);
}

/**
 * The shell's call to a cloud file by its app's DID alone: Delete now on a file in Trash (_purge), closing a file to
 * the web (_openweb { open: false }), leaving someone else's (DELETE _members { user: the person }), joining one by a
 * link's key before its app is here (_join { key }, pages/ShareOpen.tsx), or a copy to download (fileCopy). None runs app
 * code (the cloud's runner answers them before it picks a build, workers/cloud/app-runner.ts), so they need no build, no
 * bundle and no app on this device: a file whose app isn't here can still be deleted, closed, left or downloaded. Throws
 * the cloud's refusal, as a CloudError.
 */
export async function callByDid(did: string, id: string, call: "_purge" | "_openweb" | "_members" | "_join", body: unknown = {}, method: "POST" | "DELETE" = "POST"): Promise<void> {
  dropWarmedInfo(id);
  await askByDid(did, id, call, method, body);
  dropLiveWorkersCache(did);
}
/** That call itself: the cloud's answer, once it isn't a refusal. */
async function askByDid(did: string, id: string, call: string, method: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  const url = backendUrl(`/actor/${id}/${call}`);
  if (!url) throw new CloudError("bad-path", "Not a file in the cloud.");
  const go = async (fresh = false) => {
    const { bearer, proof } = await signed(did, method, url, fresh);
    return fetch(url, {
      method,
      headers: { authorization: `Bearer ${bearer}`, dpop: proof, [SHELL_CALL_HEADER]: "1", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      credentials: "omit",
      cache: "no-store",
      redirect: "manual",
      signal,
    });
  };
  let res = await go();
  // An expired or rotated token: once more with a new one.
  if (res.status === 401) res = await go(true);
  if (!res.ok) throw refusal(res, await res.json().catch(() => null));
  return res;
}

/** A copy of a file as a .zip, for its owner (GET /actor/<id>/_export, workers/cloud/export.ts), as it starts to come. */
export const fileCopy = (did: string, id: string, signal?: AbortSignal): Promise<Response> => askByDid(did, id, "_export", "GET", undefined, signal);

/** The shell's Share and History sheets: a file's people, links, info and copies, as its host answers them. Throws the host's refusal. */
export async function shareCall<T>(app: BackendApp, id: string, call: "_info" | "_members" | "_links" | "_people" | "_openweb" | "_agents" | "_storage" | "_join" | "_history", method = "GET", body?: unknown): Promise<T> {
  if (method !== "GET") dropWarmedInfo(id);
  const res = await actorCall(app, id, call, method, body);
  // Closing to the web, members, links, room, a restore: the person's own change, so the file list is read again.
  if (res.ok && method !== "GET") dropLiveWorkersCache(app.did);
  const out = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok || !out) throw refusal(res, out);
  return out;
}

/**
 * One step of forking a file (POST /actor/<id>/_fork, workers/cloud/fork.ts): the shell's own call, made once the
 * file's owner said yes. `more`: the copy isn't whole yet, and the next step goes on with it.
 */
export async function forkStep(app: BackendApp, id: string, body: { app?: string; hash?: string; fork?: string }): Promise<{ more: string } | { id: string; title: string }> {
  const res = await actorCall(app, id, "_fork", "POST", body);
  const out = (await res.json().catch(() => null)) as { fork?: string; id?: string; title?: string; error?: string; message?: string } | null;
  if (!res.ok || !out) throw refusal(res, out);
  if (res.status === 202 && out.fork) return { more: out.fork };
  if (!out.id) throw refusal(res, null);
  dropLiveWorkersCache(app.did);
  if (body.app) dropLiveWorkersCache(body.app);
  return { id: out.id, title: out.title ?? "" };
}

/**
 * A file's name as the file itself gives it: its LiveWorker's title() method, through the host's RPC route.
 * Undefined when the class has none, the host refuses, or it takes over 5 s. The shell
 * shows it and keeps no copy.
 */
export async function fileTitle(app: BackendApp, id: string): Promise<string | undefined> {
  try {
    const res = await actorCall(app, id, "_rpc", "POST", { method: "title", args: [] }, AbortSignal.timeout(5000));
    if (!res.ok) return undefined;
    const out = (await res.json().catch(() => null)) as { result?: unknown } | null;
    const title = typeof out?.result === "string" ? out.result.replace(/\s+/g, " ").trim().slice(0, 120) : "";
    return title || undefined;
  } catch {
    return undefined;
  }
}

/** This app's LiveWorkers in the user's cloud Trash ([] signed out, or when the app has none there); undefined when the cloud didn't answer. */
export async function listTrash(app: BackendApp): Promise<TrashEntry[] | undefined> {
  if (!declares(app)) return [];
  const acct = await loadAccount();
  if (acct.status !== "signed-in") return acct.status === "unavailable" && acct.unreachable ? undefined : [];
  try {
    const res = await cloudSide(app).fetch("/trash", { method: "GET", signal: AbortSignal.timeout(CLOUD_LIST_MS) });
    return res.ok ? ((await res.json()) as { actors: TrashEntry[] }).actors : undefined;
  } catch {
    return undefined;
  }
}

export interface TrashEntry {
  id: string;
  name: string;
  /** Its title in Files when it was deleted. */
  title?: string;
  /** When it was deleted (ms). */
  deleted: number;
}

/** A new LiveWorker of this app on the default host, made by the shell (`home`: its home file there; `draft`: unsaved draft; `once`: hosts.ts createLiveWorker). Throws the host's refusal. */
export async function newLiveWorker(
  app: BackendApp,
  name: string,
  { home = false, host, title, folder, draft = false, once }: { home?: boolean | "if-free"; host?: string; title?: string; folder?: string; draft?: boolean; once?: string } = {},
): Promise<LiveWorkerEntry & { host: string }> {
  const res = await createLiveWorker(app, name, cloudSide(app), { home, host, title, folder, draft, once });
  const body = (await res.json().catch(() => null)) as (LiveWorkerEntry & { host: string; error?: string; message?: string }) | null;
  if (!res.ok || !body) throw refusal(res, body);
  dropLiveWorkersCache(app.did);
  return body;
}

/** How long New waits to hear whether a draft is still blank before it makes another. */
const BLANK_MS = 2_500;

/** Whether the cloud is sure nobody ever changed draft `id`, and that only this browser opened it (app-runner.ts #blank); undefined when it didn't say. */
export async function isBlank(app: BackendApp, id: string): Promise<boolean | undefined> {
  try {
    const res = await actorCall(app, id, "_blank", "GET", undefined, AbortSignal.timeout(BLANK_MS));
    const body = (await res.json()) as { blank?: unknown; error?: unknown };
    // Gone, or in Trash: nothing to hand out, and the next draft is asked about.
    return res.ok ? body.blank === true : res.status === 404 && body.error === "no-actor" ? false : undefined;
  } catch {
    return undefined;
  }
}

/** Whether one of the app server's model calls since `since` (the cloud's ms) was refused, and why. */
async function aiRefusedSince(did: string, since: string): Promise<string | null> {
  const res = await fetch(`/api/cloud/ai/refused?app=${encodeURIComponent(did)}&since=${encodeURIComponent(since)}`, {
    credentials: "same-origin",
    cache: "no-store",
  }).catch(() => undefined);
  if (!res?.ok) return null;
  return ((await res.json().catch(() => null)) as { refused?: string | null } | null)?.refused ?? null;
}

/**
 * What a frame's backend call found about the person's access: an answer, signed out, the sign-in not readable just
 * now, no answer from the cloud, not a member, or no such file (deleted, or never there). `liveWorker`: the LiveWorker the call went to. Other refusals say nothing of it. `role`: their
 * role in it now, on an answer that says it (the cloud's x-alto-role; a WebSocket's opening can't).
 */
/**
 * `server`: the call was to the app's server (a route handler), which needs the person signed in. `making`: it was to make
 * a file (liveWorkers.create).
 */
type Access = { state: "ok" | "signed-out" | "unreachable" | "no-answer" | "not-member" | "missing"; liveWorker?: string; role?: Role; server?: true; making?: true };

const liveWorkerOf = (path: string) => {
  const m = /^\/actor\/([^/?]+)/.exec(path);
  return m ? decodeURIComponent(m[1]) : undefined;
};

/** What an answer to a frame's backend call at `path` says about the person's access. */
async function accessOf(res: Response, path: string): Promise<Access | undefined> {
  const liveWorker = liveWorkerOf(path);
  const server = path.startsWith("/server/");
  const making = /^\/actors\/[^/?]/.test(path);
  const at = (state: Access["state"]): Access => ({ state, ...(liveWorker && { liveWorker }), ...(server && { server: true as const }), ...(making && { making: true as const }) });
  if (res.ok || res.status === 101) {
    const role = res.headers.get(ROLE_HEADER);
    return isRole(role) && liveWorker ? { ...at("ok"), role } : at("ok");
  }
  if (res.status !== 401 && res.status !== 403 && res.status !== 404 && res.status < 500) return undefined;
  const err = (await res.clone().json().catch(() => null)) as { error?: string } | null;
  if (res.status === 401 && err?.error === "signed-out") return at("signed-out");
  if (res.status === 503 && err?.error === "unreachable") return at("unreachable");
  // Any other failure of the host's, or no answer from it ("no-answer"): but for one not added here ("no-host"), which
  // trying again doesn't change.
  if (res.status >= 500 && !readRefusal(res.status, err).answered && err?.error !== "no-host" && liveWorker) return at("no-answer");
  if (res.status === 403 && err?.error === "not-member" && liveWorker) return at("not-member");
  if (res.status === 404 && err?.error === "no-actor" && liveWorker) return at("missing");
  return undefined;
}

/**
 * Serves one frame's handle port. `current` returns the app as it is now
 * (an update can replace the bundle while it runs). `onAccess` hears what
 * each call found about the person's access. `cap`: the frame of a file another
 * app shows (alto.embedFile), whose every call runs as a viewer at most
 * (ROLE_CAP_HEADER). `started` waits for the person's first press in an app a link brought (sandbox.ts): a new file,
 * and a call to its server when its build lists hosts, wait for it. Returns a cleanup.
 */
export function serveBackend(
  port: MessagePort,
  current: () => Promise<BackendApp>,
  onAiRefused?: (refused: string) => void,
  onAccess?: (access: Access) => void,
  onShareCall?: (liveWorker: string) => void,
  cap?: "viewer",
  started: () => Promise<void> = () => Promise.resolve(),
): () => void {
  const aborts = new Map<number, AbortController>();
  const sockets = new Map<number, WebSocket>();
  const send = (m: unknown, transfer: Transferable[] = []) => port.postMessage(m, transfer);

  async function doFetch(m: Extract<Message, { op: "fetch" }>) {
    const abort = new AbortController();
    aborts.set(m.id, abort);
    try {
      const url = backendUrl(m.path);
      const path = url ? pathOf(url) : "";
      const method = typeof m.method === "string" ? m.method.toUpperCase() : "";
      let res: Response;
      if (!url) res = jsonError(400, "bad-path", "Not a backend path.");
      else if (!METHODS.has(method)) res = jsonError(405, "method", `${m.method} is not allowed.`);
      // A read-only frame (a file another app shows) makes no new file and joins no link either.
      else if (cap && method !== "GET" && method !== "HEAD" && /^\/actors(?:[/?]|$)|^\/actor\/[^/?]+\/_join(?:[/?]|$)/.test(path)) res = jsonError(403, "read-only", "This file is shown inside another app, read-only.");
      else if (await joinedByShell(await current(), path.split("?")[0]!, method, m.body instanceof ArrayBuffer ? m.body : undefined)) res = Response.json({ joined: true });
      else if (shellOnlyCall(path, method)) {
        const sharing = shareCallOf(path);
        if (sharing) {
          onShareCall?.(decodeURIComponent(sharing));
          res = jsonError(403, "shell-only", "Only Alto's Share sheet changes who a file is shared with. It opens for the person right after a click in the app.");
        } else res = jsonError(403, "shell-only", "Only Alto itself makes this call. An app can't delete, restore, fork, join or share a file, or change its web access, storage, agents or network.");
      }
      else if (m.body !== undefined && (!(m.body instanceof ArrayBuffer) || m.body.byteLength > MAX_BODY)) {
        res = jsonError(413, "too-big", "Request bodies are capped at 1 MB.");
      } else {
        const making = method === "POST" && /^\/actors\//.test(path);
        if (making || (path.startsWith("/server/") && (await current()).network)) await started();
        abort.signal.throwIfAborted();
        const app = await current();
        const headers = new Headers();
        for (const [k, v] of Array.isArray(m.headers) ? m.headers : []) {
          if (typeof k === "string" && typeof v === "string" && !DROPPED.test(k) && !isPlatformHeader(k)) headers.set(k, v);
        }
        // An older app's data call: its build's hosts are the person's to allow, as for one that asks its build first.
        if (app.network && !controlCall(path, method)) await allowBuildNetwork(app, await hashOf(app));
        const body = method === "GET" || method === "HEAD" ? undefined : m.body;
        const targetActor = method !== "GET" && method !== "HEAD" ? liveWorkerOf(path) : undefined;
        if (targetActor) dropWarmedInfo(targetActor);
        // A warmed answer is the person's own role's: never a capped frame's.
        const warmed = method === "GET" && ![...headers.keys()].length && !cap ? await takeWarmedInfo(app, path) : undefined;
        if (cap) headers.set(ROLE_CAP_HEADER, cap);
        abort.signal.throwIfAborted();
        res =
          warmed ??
          (await routeLiveWorker(app, { method, path, headers, body, signal: abort.signal }, cloudSide(app))) ??
          (await sendToCloud(app, url, method, headers, body, abort.signal));
        if (
          res.ok &&
          method !== "GET" &&
          method !== "HEAD" &&
          /^\/(?:actors(?:\/|$)|actor\/[^/?]+\/_(?:join|members)(?:[/?]|$))/.test(path)
        ) {
          dropLiveWorkersCache(app.did);
        }
      }
      // For the shell, not the app.
      const refused = res.headers.get(AI_REFUSED_HEADER);
      const since = res.headers.get(AI_SINCE_HEADER);
      if (refused) onAiRefused?.(refused);
      const access = await accessOf(res, path);
      if (access) onAccess?.(access);
      // For the shell, not the app: the page hears its role through alto.onAccess.
      const headers = [...res.headers].filter(([k]) => !/^x-alto-(ai-|role$)/i.test(k));
      send({ op: "head", id: m.id, status: res.status, statusText: res.statusText, headers });
      if (res.body) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          send({ op: "chunk", id: m.id, data: value }, [value.buffer]);
        }
      }
      send({ op: "end", id: m.id });
      // A streamed server response makes its model calls as it streams: once it ends, was one refused?
      if (onAiRefused && !refused && since && !res.headers.get("content-length")) {
        const app = await current();
        void aiRefusedSince(app.did, since).then((r) => r && onAiRefused(r));
      }
    } catch (e) {
      if (!abort.signal.aborted) send({ op: "error", id: m.id, code: "network", message: e instanceof Error ? e.message : String(e) });
    } finally {
      aborts.delete(m.id);
    }
  }

  /**
   * @deprecated The shell's relay of backend.connect, for apps built on @assistant-ui/appos 0.0.34 and older, whose sockets
   * still come here; a newer client opens its socket straight to the host (@alto-os/sdk directSocket). Removed on
   * Jan 14, 2027, a release after the direct calls.
   */
  async function doSocket(m: Extract<Message, { op: "ws" }>) {
    const url = backendUrl(m.path);
    const path = url ? pathOf(url) : "";
    // A dial the app closes (or the frame leaving) aborts: its awaits cross tasks, and no socket is made after them.
    const abort = new AbortController();
    aborts.set(m.id, abort);
    try {
      if (!url) throw new CloudError("bad-path", "Not a backend path.");
      const liveWorker = /^\/actor\/([^/?]+)/.exec(path);
      if (liveWorker && parseLiveWorkerId(liveWorker[1])?.host !== "cloud") {
        throw new CloudError("unsupported", "Live connections reach only live files in the cloud for now.");
      }
      const app = await current();
      await checkSignedIn();
      const [, hash] = await Promise.all([
        token(app.did),
        hashOf(app),
        ensureUploaded(app.did, uploadOf(app)),
      ]);
      // The proof names the dial as an https request (its htu), so it is signed for the URL as it is here.
      const dialed = new URL(url);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("alto_v", encodeURIComponent(app.version ?? "0"));
      if (app.build !== undefined) url.searchParams.set("alto_b", String(app.build));
      url.searchParams.set("alto_h", hash);
      if (cap) url.searchParams.set(ROLE_CAP_PARAM, cap);
      const own = (Array.isArray(m.protocols) ? m.protocols : []).filter(
        (p) => typeof p === "string" && /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/.test(p) && !p.startsWith("alto"),
      );
      // Signed last, after the upload: a proof lives a minute, and a big bundle on a slow link takes longer.
      const { bearer, proof } = await signed(app.did, "GET", dialed);
      if (abort.signal.aborted) return send({ op: "ws-close", id: m.id, code: 1000, reason: "", clean: true });
      const ws = new WebSocket(url, ["alto", `alto.bearer.${bearer}`, `alto.dpop.${proof}`, ...own]);
      ws.binaryType = "arraybuffer";
      sockets.set(m.id, ws);
      ws.onopen = () => {
        const liveWorker = liveWorkerOf(path);
        onAccess?.({ state: "ok", ...(liveWorker && { liveWorker }) });
        send({ op: "ws-open", id: m.id, protocol: ws.protocol === "alto" ? "" : ws.protocol });
      };
      ws.onmessage = (e) => send({ op: "ws-message", id: m.id, data: e.data });
      ws.onclose = (e) => {
        sockets.delete(m.id);
        send({ op: "ws-close", id: m.id, code: e.code, reason: e.reason, clean: e.wasClean });
      };
    } catch (e) {
      const code = (e as { code?: string })?.code;
      const liveWorker = liveWorkerOf(path);
      if (code === "signed-out" || code === "unreachable") onAccess?.({ state: code, ...(liveWorker && { liveWorker }) });
      send({ op: "error", id: m.id, code: code ?? "network", message: e instanceof Error ? e.message : String(e) });
    } finally {
      aborts.delete(m.id);
    }
  }
  /**
   * What one of the app's own calls found (it went straight to the host, so the shell only hears of it): the access
   * it says, for the shell's notices, and an AI call the host refused, which the shell checks with the cloud itself
   * (aiRefusedSince) rather than take the app's word.
   */
  async function seen(m: Extract<Message, { op: "seen" }>) {
    if (typeof m.path !== "string" || typeof m.status !== "number") return;
    const path = m.path.slice(0, 4096);
    const headers = new Headers();
    const role = m["x-alto-role"];
    if (typeof role === "string") headers.set(ROLE_HEADER, role.slice(0, 32));
    const error = typeof m.error === "string" ? m.error.slice(0, 64) : undefined;
    const status = m.status >= 200 && m.status <= 599 ? m.status : 500;
    const access = await accessOf(new Response(error ? JSON.stringify({ error }) : null, { status, headers }), path);
    if (access) onAccess?.(access);
    const since = m["x-alto-ai-since"] ?? (m["x-alto-ai-refused"] !== undefined ? String(Date.now() - 60_000) : undefined);
    if (onAiRefused && typeof since === "string" && /^\d{1,16}$/.test(since)) {
      const app = await current();
      void aiRefusedSince(app.did, since).then((r) => r && onAiRefused(r));
    }
  }

  port.onmessage = (e: MessageEvent<Message>) => {
    const m = e.data;
    if (m && typeof m === "object" && m.op === "seen") return void seen(m);
    if (!m || typeof m !== "object" || typeof m.id !== "number") return;
    switch (m.op) {
      case "fetch":
        void doFetch(m);
        break;
      case "abort":
        aborts.get(m.id)?.abort();
        aborts.delete(m.id);
        break;
      // The deprecated socket relay (doSocket), until Jan 14, 2027.
      case "ws":
        void doSocket(m);
        break;
      case "ws-send": {
        const ws = sockets.get(m.id);
        if (ws?.readyState === WebSocket.OPEN && (typeof m.data === "string" || m.data instanceof ArrayBuffer)) ws.send(m.data);
        break;
      }
      case "ws-close":
        if (!sockets.has(m.id)) aborts.get(m.id)?.abort();
        try {
          sockets.get(m.id)?.close(typeof m.code === "number" ? m.code : undefined, typeof m.reason === "string" ? m.reason : undefined);
        } catch {
          sockets.get(m.id)?.close();
        }
        break;
    }
  };
  port.start();
  return () => {
    for (const a of aborts.values()) a.abort();
    for (const ws of sockets.values()) ws.close();
    aborts.clear();
    sockets.clear();
    port.close();
  };
}
