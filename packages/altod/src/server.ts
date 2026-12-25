// altod: an Alto host (Alto spec 08-live-workers.md, "Other hosts") for one owner's own machine. It answers the
// shell's alto-host/v1 wire: its own sign-in (signin.ts), the builds it keeps (bundles.ts), and each LiveWorker file,
// which runs in a Pinboard instance with a walled box of its own (files.ts).
import { randomBytes } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { createWorker } from "@assistant-ui/pinboard";
import { SandboxError } from "@assistant-ui/pinboard/sandbox";
import { Hono } from "hono";
import { createAgents, signInEnded, type AgentCaller } from "./agents.ts";
import { buildName, bundleForDownload, keepBundle, keptBuild } from "./bundles.ts";
import { altodCommand } from "./commands.ts";
import { createAppTokens } from "./dbat.ts";
import { b64url, replayStore } from "./dpop.ts";
import { systemLookup, type Lookup } from "./egress.ts";
import { AGENT_HEADER, CAPACITY_REFUSAL, DEFAULT_STORAGE_MB, REFUSAL_HEADER, armSchedules, boxDir, fileObject, hostDir, type ActiveFile, type BoxLimits } from "./files.ts";
import { copyDir, dropCopy } from "./history.ts";
import {
  APP_HEADER,
  BLOB_LIMITS,
  BUNDLE_HASH,
  DISCOVERY_PATH,
  DeployError,
  HOST_API,
  MAX_BUNDLE_BYTES,
  TokenError,
  appPreflight,
  cliUrlApp,
  directAppOrigin,
  historyCaller,
  hostOrigin,
  parseDid,
  parseHostLiveWorkerId,
  parseLiveWorkerId,
  rangeAnswer,
  releaseLess,
  releaseOf,
  shellOnlyCall,
  shownCopy,
  withAppCors,
  type DbatClaims,
} from "./kit.ts";
import { createSessions } from "./session.ts";
import { cors, createSignIn, readBytes, type Authorized } from "./signin.ts";
import { ROLE_CAP_HEADER, isProxyHeader, roleCapOf } from "../../../workers/dashboard/src/lib/cloud-headers.ts";
import { releaseLabel } from "../../../workers/dashboard/src/lib/swbn/release.ts";
import { checkPlace, fileMinute, holdFolder, openStore, storePath, type FileRow, type Store } from "./store.ts";
import { createWakes, type NotWoken } from "./wakes.ts";

export interface AltodOptions {
  /** Where altod keeps everything: its records, the builds, each file's box folder and the host's folder for it. */
  dataDir: string;
  /** The origin shells reach this host at: https://<host> (http only for localhost or 127.0.0.1). */
  origin: string;
  /** Says it's a server that stays up (alto_always_on): Alto's New counts it as one. */
  alwaysOn?: boolean;
  /** Says it's on the owner's own network (alto_local_network): its apps' frames get the local network. */
  localNetwork?: boolean;
  limits?: Partial<BoxLimits>;
  /** The most each file's own SQLite may hold: the cloud's 256 MB unless given. */
  storageBytes?: number;
  /** How long a file's box stays up with no requests. */
  idleTimeoutMs?: number;
  sweepIntervalMs?: number;
  lookup?: Lookup;
  now?: () => number;
  /** The most files whose boxes run at once; past it a call to another file stops the one idle longest, or gets 503 host-busy when none is idle. */
  maxBoxes?: number;
  onLog?: (file: string, line: string) => void;
  log?: (line: string) => void;
}

/** callMs: over the 25 seconds an agent's wait_for_events may take, as a call past it stops the file's box for everyone on it. */
export const DEFAULT_LIMITS: BoxLimits = { callMs: 30_000, memoryMb: 384 };
/** The cloud's cap on an RPC's body. */
const RPC_BYTES = 1024 * 1024;
/** The most of a request the host reads for a file's own fetch(). */
const FETCH_BYTES = 16 * 1024 * 1024;
const REPORTS_BYTES = 256 * 1024;
/** What this log takes of the lines each file's app prints and its streams' errors, of each file's schedule errors, and of each app's page errors, in LOG_MS from the first. */
const LOG_BYTES = 256 * 1024;
/** The most of one such line, in characters: what Pinboard's sandbox cuts a printed line to. */
const LOG_LINE = 16_384;
const LOG_MS = 5 * 60_000;
/** The most files woken at once for their schedules. One box slot is left to people's calls. */
const WAKES_AT_ONCE = 4;
const CLASS_RE = /^[A-Z][A-Za-z0-9_]{0,63}$/;
const INTERNAL = "http://altod.internal/file";
/** How often copies whose days are over are looked for (history.ts), in files nobody opens too. */
const DROP_COPIES_MS = 24 * 3600_000;
/** The door for an app's own calls, with its app token (the spec: `/api/cloud/app/v1/…` on every host). */
const APP_API = "/api/cloud/app/v1";
/** The door for an agent's calls to a file, with its login's app token: the address Alto's CLI gives a file on any host. */
const AGENT_API = "/api/cloud/cli/app";

/** Whether a path inside a file is under its MCP server's segment, /mcp, in any case or percent-encoding (workers/cloud/app-runner.ts isMcpPath). */
function isMcpPath(first: string): boolean {
  try {
    return decodeURIComponent(first).toLowerCase() === "mcp";
  } catch {
    return false;
  }
}
/** What a stream whose sign-in has ended fails with. */
const SIGN_IN_ENDED = new Error("The sign-in this answer was streaming to has ended.");

export type Altod = Awaited<ReturnType<typeof createAltod>>;

/** Why this Node can't run boxes, or undefined: the kit's storage in a box uses node:sqlite as Node 24 has it. */
export function nodeTooOld(version = process.versions.node): string | undefined {
  if (Number(version.split(".")[0]) >= 24) return undefined;
  return `Boxes need Node 24 or later; this is Node ${version}. Upgrade it: nodejs.org's build, \`nvm install 24\`, or \`brew upgrade node\` on a Mac.`;
}

export async function closeAfterFailure(close: () => void | Promise<void>) {
  try {
    await close();
  } catch {
    // Keep the original error if cleanup also fails.
  }
}

export async function createAltod(options: AltodOptions) {
  const old = nodeTooOld();
  if (old) throw new Error(old);
  const startup = new AsyncDisposableStack();
  try {
    return await startAltod(options, startup);
  } catch (e) {
    await closeAfterFailure(() => startup.disposeAsync());
    throw e;
  }
}

async function startAltod(options: AltodOptions, startup: AsyncDisposableStack) {
  const origin = hostOrigin(options.origin);
  if (!origin || origin !== options.origin)
    throw new Error(`The host's origin is https://<host> with nothing after it (http only for localhost or 127.0.0.1), not ${options.origin}.`);
  // Alto's shell frames a host's broker page from https only on the default port (its CSP: https://*/dbat/frame), so
  // on any other port an app's page gets no token and says the host can't be reached.
  if (origin.startsWith("https:") && new URL(origin).port !== "")
    throw new Error(
      `Alto's shell opens a host's /dbat/frame only on https's port 443, so apps would get no token from ${origin}. Serve altod on 443 (\`tailscale serve --bg 8787\`, or your proxy on 443) and pass --origin without a port.`,
    );
  // Pinboard's createSandbox checks them, at startup in altod start's checkBoxes and at every box's start.
  const limits: BoxLimits = {
    memoryMb: options.limits?.memoryMb ?? DEFAULT_LIMITS.memoryMb,
    callMs: options.limits?.callMs ?? DEFAULT_LIMITS.callMs,
  };
  const now = options.now ?? Date.now;
  const print = options.log ?? ((line: string) => console.error(`[altod] ${line}`));
  // All of altod's and Pinboard's log lines go through here, as any of them may quote an app, a page or a site.
  const log = (line: string, error?: unknown) => print(printable(line) + (error === undefined ? "" : `: ${printableError(error)}`));
  const appLog = createAppLog(log);
  // Apart from what the app prints, which would hide why its schedules failed.
  const scheduleError = (id: string, line: string) => appLog.line(`schedule error in ${id}`, line);
  const maxBoxes = options.maxBoxes ?? 32;
  const { dataDir } = options;
  const noOwner = new Error(
    `altod has no owner in ${dataDir}. Run: ${altodCommand("init", dataDir)}`,
  );
  const path = storePath(dataDir);
  // Held before anything there is opened; a folder without a host gets no lock file.
  checkPlace(path, noOwner);
  const hold = holdFolder(dataDir);
  startup.defer(() => hold.close());
  const store = openStore(path, noOwner, true);
  startup.defer(() => store.close());
  if (!store.owner()) throw noOwner;
  const activeFiles = new Map<string, ActiveFile>();
  const unarmed = new Set<string>();
  const wakes = createWakes({
    now,
    atOnce: Math.max(1, Math.min(WAKES_AT_ONCE, maxBoxes - 1)),
    wake: wakeFile,
    log,
    scheduleError,
  });
  async function finishDeletion(id: string) {
    if (!parseHostLiveWorkerId(id)) throw new Error("Invalid file id in the deletion queue.");
    wakes.gone(id);
    await activeFiles.get(id)?.close();
    await rm(boxDir(dataDir, id), { recursive: true, force: true });
    await rm(hostDir(dataDir, id), { recursive: true, force: true });
    store.finishFileDeletion(id);
  }
  for (const id of store.pendingFileDeletions()) {
    try {
      await finishDeletion(id);
    } catch (e) {
      log(`could not finish deleting ${id}: ${String(e)}`);
    }
  }
  // Copies of files past their days, and at the start, before any file is open, folders no list names (a copy cut off).
  // One that can't be deleted keeps none of the others: the next start tries it again.
  const deleteCopy = (file: string, copy: string) =>
    dropCopy(copyDir(hostDir(dataDir, file), copy)).catch((e: unknown) => log(`could not delete an old copy of ${file}: ${String(e)}`));
  async function dropCopies() {
    for (const c of store.dropCopies(now())) await deleteCopy(c.file, c.id);
  }
  try {
    await dropCopies();
    for (const { id } of store.files()) {
      const kept = new Set(store.copies(id).map((c) => c.id));
      for (const name of await readdir(join(hostDir(dataDir, id), "copies")).catch(() => [])) if (!kept.has(name)) await deleteCopy(id, name);
    }
  } catch (e) {
    log(`could not delete old copies: ${String(e)}`);
  }
  const dropping = setInterval(() => void dropCopies().catch((e: unknown) => log(`could not delete old copies: ${String(e)}`)), DROP_COPIES_MS);
  dropping.unref();
  startup.defer(() => clearInterval(dropping));
  const sessions = createSessions({ store, now });
  const appTokens = await createAppTokens({ store, origin, sessions, lookup: options.lookup ?? systemLookup, now });
  // Each app's page origins, as its tokens named them at the door: kept while this process runs, and learned again
  // from the first call after a restart, before that call starts the file's box.
  const appOrigins = new Map<string, Set<string>>();
  const signIn = createSignIn({
    store,
    origin,
    replay: replayStore(),
    alwaysOn: options.alwaysOn ?? false,
    localNetwork: options.localNetwork ?? false,
    now,
    ...(options.lookup ? { lookup: options.lookup } : {}),
    sessions,
    signedIn: (request, sid) => appTokens.brokerCookies(request, sid),
    signedOut: (request) => appTokens.endCookies(request),
    log,
  });
  const agents = await createAgents({ store, dataDir, origin, sessions, signIn, now, log });

  // Pinboard's routes are never served: only this process calls them (worker.fetch below), so the attestation local
  // mode turns off guards nothing here, and its "not for production" banner and refusal don't apply.
  process.env.PINBOARD_ALLOW_DEV_IN_PRODUCTION ??= "1";
  const worker = createWorker({
    hosts: {
      "/file": {
        object: fileObject({
          store,
          activeFiles,
          dataDir,
          origin,
          now,
          limits,
          storageBytes: options.storageBytes ?? DEFAULT_STORAGE_MB * 1024 * 1024,
          ...(options.lookup ? { lookup: options.lookup } : {}),
          onLog: options.onLog ?? ((file, line) => log(`${file}: ${line}`)),
          onAppLog: options.onLog ?? appLog.line,
          onScheduleError: options.onLog ?? scheduleError,
          setWake: wakes.set,
          unarmed,
          onStarted: wakes.started,
          appOrigins: (did) => [...(appOrigins.get(did) ?? [])].sort(),
        }),
        idleTimeoutMs: options.idleTimeoutMs ?? 5 * 60_000,
        maxInstances: maxBoxes,
        // The file idle longest gives up its slot, and its box is gone before the next file's starts.
        closeIdleAtCapacity: true,
        sweepIntervalMs: options.sweepIntervalMs ?? 5_000,
      },
    },
    log: {
      info: log,
      warn: (msg: string, error?: unknown) => {
        if (!msg.startsWith("DEV MODE: pinboard worker local mode")) log(msg, error);
      },
      error: log,
    },
  });
  startup.defer(() => worker.close());
  worker.start();
  const onLog = options.onLog ?? ((file: string, line: string) => log(`${file}: ${line}`));
  for (const file of store.files()) {
    try {
      await armSchedules({ store, dataDir, now, setWake: wakes.set, unarmed, onLog }, file);
    } catch (e) {
      log(`${file.id}: could not read its schedules: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Every call to a file. One whose answer breaks off midway says so in the file's log. */
  async function callFile(id: string, request: Request): Promise<Response> {
    const res = await worker.fetch(request);
    if (!res.body) return res;
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    void res.body.pipeTo(writable).catch((e: unknown) => {
      // A box altod stopped (its file deleted or moved to a new build) is no fault.
      if (e instanceof SandboxError && e.code !== "stopped") appLog.line(id, `an answer was cut short: ${e.message}`);
    });
    return new Response(readable, res);
  }

  /** Runs a file's due schedules, on the build it has: only the owner's own call moves a file to a newer one (gate). */
  async function wakeFile(id: string): Promise<NotWoken | undefined> {
    if (!store.file(id)) return;
    const res = classGone(id) ?? (await callFile(id, new Request(`${INTERNAL}/${id}/control/wake`, { method: "POST" })));
    if (res.ok) return;
    const { message } = (await res.json().catch(() => ({}))) as { message?: string };
    // Deleted meanwhile.
    if (!store.file(id)) return;
    if (res.headers.get(REFUSAL_HEADER) === CAPACITY_REFUSAL) return { why: `all ${maxBoxes} box slots are in use (--max-boxes).`, busy: true };
    return { why: message ?? `its box answered ${res.status}.`, busy: false };
  }

  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers: { ...cors(), ...headers } });
  const fail = (status: number, error: string, message: string, extra: Record<string, unknown> = {}) => json({ error, message, ...extra }, status);

  const entry = (f: FileRow) => ({
    id: f.id,
    name: f.className,
    role: "owner" as const,
    ...(f.home ? { home: true as const } : {}),
    updated: fileMinute(f.updated),
  });
  const bundleUrl = (hash: string) => `${origin}/apps/${hash}.wbn`;
  const hostName = new URL(origin).host;

  /**
   * The build the shell runs (x-alto-client-hash) against the file's: a newer one the host keeps moves the file to it.
   * Once a file has run, it never moves to a build older than its own. Only the owner's call moves it (`isOwner`): a
   * view-only one waits, since the move runs the app's onUpgrade on the file's data. The cloud also moves a file, on
   * anyone's call, to a build its trusted feed lists; altod reads no feeds.
   */
  async function gate(file: FileRow, hash: string | null, isOwner: boolean): Promise<Response | undefined> {
    if (!hash) return fail(400, "client-version", "Send x-alto-client-hash: the hash of the build the shell runs.");
    const build = await keptBuild({ store, dataDir }, hash);
    if (!build || build.did !== file.did) return fail(409, "bundle-unknown", "Send this build of the app first.", { hash });
    if (hash === file.build) return undefined;
    const running = store.build(file.build);
    // The owner's own newer client is the owner's approval, as in the cloud; an older one is served by the newer build.
    const newer = running && releaseLess(releaseOf(running.record), releaseOf(build.record));
    if (!newer && running && (await keptBuild({ store, dataDir }, file.build))) return undefined;
    // Recovery can take long enough for another call to switch builds or delete the file.
    const current = store.file(file.id);
    if (!current) return fail(404, "no-actor", "There's no such live file here.");
    if (current.build !== file.build) return gate(current, hash, isOwner);
    // The file's build can't run here (its files are gone). The shell's own build takes over unless it's older and the
    // file has run: older code never runs on data a newer build's onUpgrade changed, and one that failed or was cut
    // short may have changed some with file.ran still naming the build before it.
    if (current.ran && (!running || releaseLess(releaseOf(build.record), releaseOf(running.record))))
      return fail(409, "build-gone", "This file is on a newer build of the app than this one, and that build's files are gone from this host. Open it from an Alto that runs that build; it sends the build again.", { hash: file.build });
    if (!isOwner)
      return fail(409, "upgrade-pending", `This file isn't on version ${releaseLabel(releaseOf(build.record))} of the app yet. Open the file itself to update it.`);
    store.setBuild(file.id, hash);
    return undefined;
  }

  /** The cloud's check (app-runner.ts): a build whose backend dropped the file's class runs nothing for it. */
  function classGone(id: string): Response | undefined {
    const row = store.file(id);
    const record = row && store.build(row.build)?.record;
    if (row && record?.backend?.classes.includes(row.className)) return undefined;
    return fail(404, "no-class", `This app's backend has no class ${row?.className ?? ""}.`);
  }

  async function actor(request: Request, app: string, segments: string[]): Promise<Response> {
    const id = segments[0] ?? "";
    // A file shown inside another app (alto.embedFile, a widget on Home) runs as a viewer at most, and not as its owner
    // for this host's own calls. The cap only lowers, so any caller may send it.
    const cap = roleCapOf(request);
    if (segments.length === 2 && segments[1] === "_delete" && request.method === "POST") {
      if (cap) return fail(403, "read-only", "This file is shown inside another app, read-only.");
      if (!parseHostLiveWorkerId(id) || !store.beginFileDeletion(id, app)) return fail(404, "no-actor", "There's no such live file here.");
      await finishDeletion(id);
      log(`deleted ${id} (${app})`);
      return json({ deleted: true });
    }
    const file = parseHostLiveWorkerId(id) ? store.file(id) : undefined;
    // Another app's file is no file at all to this one.
    if (!file || file.did !== app) return fail(404, "no-actor", "There's no such live file here.");
    const rest = segments.slice(1);
    const first = rest[0] ?? "";
    const method = request.method;
    if (first.startsWith("_")) {
      if (rest.length !== 1) return fail(404, "not-found", "Not a call of this host.");
      switch (first) {
        case "_info": {
          if (method !== "GET") return fail(405, "method", "GET.");
          const running = store.build(file.build)?.record;
          return json({
            id: file.id,
            className: file.className,
            owner: store.owner()!.id,
            isOwner: !cap,
            me: store.owner()!.id,
            roles: [cap ?? "owner"],
            openWeb: null,
            storage: {
              bytes: BLOB_LIMITS.totalBytes,
              blobs: BLOB_LIMITS.count,
              most: BLOB_LIMITS.totalBytes,
            },
            ...(running ? { running: { version: running.version, ...(running.build !== undefined ? { build: running.build } : {}), hash: file.build } } : {}),
          });
        }
        case "_profiles":
        case "_people": {
          if (method !== "GET") return fail(405, "method", "GET.");
          const o = store.owner()!;
          const people = [{ id: o.id, role: "owner", name: o.name }];
          return json(first === "_profiles" ? { profiles: people } : { people });
        }
        case "_rpc": {
          if (method !== "POST") return fail(405, "method", "POST.");
          const refused =
            (await gate(file, request.headers.get("x-alto-client-hash"), !cap)) ?? classGone(id);
          if (refused) return refused;
          const bytes = await readBytes(request, RPC_BYTES);
          if (!bytes) return fail(413, "too-big", "Request bodies are capped at 1 MB.");
          type Rpc = { method?: unknown; args?: unknown } | null;
          let body: Rpc;
          try {
            body = JSON.parse(new TextDecoder().decode(bytes)) as Rpc;
          } catch {
            body = null;
          }
          if (!body || typeof body.method !== "string") return fail(400, "bad-rpc", "Send { method, args }.");
          const call = new Request(`${INTERNAL}/${id}/control/rpc`, {
            method: "POST",
            headers: { "content-type": "application/json", ...(cap ? { [ROLE_CAP_HEADER]: cap } : {}) },
            body: JSON.stringify({ method: body.method, args: Array.isArray(body.args) ? body.args : [] }),
          });
          return fromBoxes(await callFile(id, call));
        }
        case "_history": {
          const refused = historyCaller(method, !cap, store.build(file.build)?.record);
          if (refused) return fail(refused.status, refused.code, refused.message);
          if (method === "GET") return json({ copies: store.copies(id).map(shownCopy) });
          const bytes = await readBytes(request, RPC_BYTES);
          let restore: unknown;
          try {
            restore = bytes && (JSON.parse(new TextDecoder().decode(bytes)) as { restore?: unknown } | null)?.restore;
          } catch {
            restore = undefined;
          }
          if (typeof restore !== "string") return fail(400, "bad-request", "Send { restore: <a copy's id> }.");
          const call = new Request(`${INTERNAL}/${id}/control/restore`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ restore }),
          });
          const res = await callFile(id, call);
          if (res.ok) log(`restored ${id} to a copy`);
          return fromBoxes(res);
        }
        case "_delete":
          return fail(405, "method", "POST.");
        default:
          return fail(404, "not-on-host", `${first} isn't on this host.`);
      }
    }
    if (isMcpPath(first)) return fail(404, "no-mcp", "This host serves a file's MCP to signed-in agents only (alto attach).");
    if (isUpgrade(request)) return noSockets();
    const refused = (await gate(file, request.headers.get("x-alto-client-hash"), !cap)) ?? classGone(id);
    if (refused) return refused;
    return toApp(request, id, rest, FETCH_BYTES);
  }

  const isUpgrade = (request: Request) => (request.headers.get("upgrade") ?? "").toLowerCase() === "websocket";
  const noSockets = () => fail(501, "no-sockets", "Live sockets to files on this host aren't supported yet.");

  /** A request for the app's own code, at the file's path `rest`, with a body of at most `max` bytes. `agent`: the agent of the owner's it is from. */
  async function toApp(request: Request, id: string, rest: string[], max: number, agent?: AgentCaller): Promise<Response> {
    const method = request.method;
    const body = method === "GET" || method === "HEAD" ? undefined : await readBytes(request, max);
    if (body === undefined && method !== "GET" && method !== "HEAD")
      return fail(413, "too-big", `Request bodies to a live file here are capped at ${max / 1024 / 1024} MB.`);
    // A body can take minutes to arrive, and its agent's sign-in may have ended meanwhile.
    if (agent && !agent.live()) return signInEnded();
    // What the caller sent for the host stays with the host: the app never sees its token or proof, nor what a proxy
    // added about them. Pinboard's own headers (pinboard-epoch tears an instance down) are for this process to set, never
    // a caller, and so is the agent.
    const headers = new Headers(request.headers);
    for (const k of ["authorization", "dpop", "cookie", "host", AGENT_HEADER]) headers.delete(k);
    for (const k of Array.from(headers.keys())) if (k.startsWith("pinboard-") || k.startsWith("pinned-") || isProxyHeader(k)) headers.delete(k);
    if (agent) headers.set(AGENT_HEADER, agent.agent);
    // The file's own path, as the shell sent it (already free of dot segments): never decoded and encoded again, which
    // would turn %252e%252e into a ".." the internal URL resolves. The URL it makes must stay inside this file.
    const url = new URL(request.url);
    const inner = new URL(`${INTERNAL}/${id}/app/${rest.join("/")}${url.search}`);
    if (!inner.pathname.startsWith(`/file/${id}/app/`) || /\\|%5c/i.test(inner.pathname)) return fail(400, "bad-path", "Not a path of this live file.");
    return fromBoxes(await callFile(id, new Request(inner, { method, headers, ...(body ? { body } : {}) })));
  }

  /**
   * A box's answer for the shell; Pinboard's own refusal when every box slot is taken says so in this host's words.
   * Pinboard's refusals are recognized by REFUSAL_HEADER, never by their body.
   */
  async function fromBoxes(res: Response): Promise<Response> {
    if (res.headers.get(REFUSAL_HEADER) === CAPACITY_REFUSAL) {
      await res.body?.cancel();
      return json({ error: "host-busy", message: `This host runs at most ${maxBoxes} files at once, and all of them are in use. Try again once one is idle.` }, 503, { "retry-after": "1" });
    }
    if (res.headers.has(REFUSAL_HEADER)) res.headers.delete(REFUSAL_HEADER);
    const answer = withCors(res);
    // nginx holds an answer back until it has all of it or a buffer full, unless the answer says not to. On every one:
    // only the app knows which are streams.
    answer.headers.set("x-accel-buffering", "no");
    return answer;
  }

  /**
   * The answer, its body ending in an error at the first chunk after `valid()` turns false: a stream stops when the
   * sign-in or app token it was opened with ends (`altod revoke` or `passwd`, from any process, or the token's expiry).
   */
  function whileValid(res: Response, valid: () => boolean): Response {
    if (res.body === null) return res;
    const reader = res.body.getReader();
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(c) {
          const { done, value } = await reader.read();
          if (done) return c.close();
          if (valid()) return c.enqueue(value);
          c.error(SIGN_IN_ENDED);
          await reader.cancel(SIGN_IN_ENDED);
        },
        cancel: (reason) => reader.cancel(reason),
      },
      { highWaterMark: 0 },
    );
    return new Response(body, res);
  }

  /**
   * An app's own call to one of its files, from its frame with its app token (@alto-os/sdk directBackend): what
   * actor() answers the shell, for the token's app alone, readable by that app's origin only.
   */
  async function door(request: Request): Promise<Response> {
    if (request.method === "OPTIONS") return appPreflight(request, appTokens.sandboxes);
    const appOrigin = directAppOrigin(request, appTokens.sandboxes);
    if (!appOrigin) return Response.json({ error: "not-an-app", message: "Only an app's own page calls here, with its app token." }, { status: 403 });
    const answer = (res: Response) => withAppCors(res, appOrigin);
    let claims: DbatClaims;
    try {
      claims = await appTokens.verify(/^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? "");
    } catch (e) {
      if (!(e instanceof TokenError)) throw e;
      return answer(fail(401, "bad-token", e.message));
    }
    // Only from the origin the broker handed it to: the browser's Origin, which a page can't set.
    if (request.headers.get("origin") !== claims.origin) return answer(fail(403, "wrong-origin", "This token was handed to another origin."));
    let seen = appOrigins.get(claims.aud);
    if (!seen) appOrigins.set(claims.aud, (seen = new Set()));
    seen.add(claims.origin);
    const path = new URL(request.url).pathname.slice(APP_API.length);
    if (shellOnlyCall(path, request.method))
      return answer(fail(403, "shell-only", "Only Alto itself deletes, restores and shares files, opens them to the web and manages their agents."));
    const segments = path.slice(1).split("/");
    if (segments[0] !== "actor" || segments.length < 3) return answer(fail(404, "not-found", "This host answers an app's own calls to its files only."));
    const id = ownId(segments[1]!);
    if (!id) return answer(fail(404, "no-actor", "There's no such live file here."));
    const res = await actor(request, claims.aud, [id, ...segments.slice(2)]);
    return answer(whileValid(res, () => claims.exp * 1000 > now()));
  }

  /** This host's own id for a file named in full, host part included, as Alto names it to apps and agents. */
  function ownId(segment: string): string | undefined {
    try {
      const ref = parseLiveWorkerId(decodeURIComponent(segment));
      return ref?.host === hostName ? `${ref.name}-${ref.key}` : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * An agent's call to a file of its sign-in's app: where the file's MCP server is (GET <file>/agent, as the cloud
   * answers it), or a request to that server (<file>/mcp). The rest of a file is the shell's and the app's own page's.
   * It runs on the build the file is on, whatever build the call names: only the owner, in Alto, moves a file to another.
   */
  async function agentCall(request: Request): Promise<Response> {
    const agent = await agents.caller(request);
    if (agent instanceof Response) return agent;
    const [, kind, name, ...rest] = new URL(request.url).pathname.slice(AGENT_API.length + 1).split("/");
    const id = kind === "actor" && ownId(name ?? "");
    const file = id ? store.file(id) : undefined;
    // Another app's file, or its own under another app's name, is no file at all to it.
    if (!file || file.did !== agent.app || cliUrlApp(request.url) !== agent.app) return fail(404, "no-actor", "There's no such live file here.");
    const path = rest.join("/");
    if (path !== "agent" && !isMcpPath(rest[0] ?? "")) return fail(404, "not-on-host", "An agent reaches a file's /agent and /mcp on this host, nothing else of it.");
    const gone = classGone(file.id);
    if (gone) return gone;
    if ((path !== "agent" && path !== "mcp") || !store.build(file.build)?.record.mcp) return fail(404, "no-mcp", "This app serves no MCP here (alto.mcp, at /mcp).");
    if (path === "agent") return request.method === "GET" ? json({ surface: "mcp" }) : fail(405, "method", "GET.");
    if (isUpgrade(request)) return noSockets();
    if (!(await keptBuild({ store, dataDir }, file.build))) return fail(409, "build-gone", "The files of this file's build are gone from this host. Open the file in Alto, which sends the build again.");
    const answered = await toApp(request, file.id, rest, RPC_BYTES, agent);
    if (!agent.live()) {
      await answered.body?.cancel();
      return signInEnded();
    }
    const res = whileValid(answered, agent.live);
    // The app's answer on this host's own origin sets no cookie there, and nothing keeps it (the cloud's sealAnswer).
    res.headers.delete("set-cookie");
    res.headers.set("cache-control", "no-store");
    res.headers.set("x-content-type-options", "nosniff");
    return res;
  }

  async function api(request: Request, auth: Authorized): Promise<Response> {
    const url = new URL(request.url);
    // Raw segments: ids, classes and hashes are checked against patterns with no escapes in them.
    const segments = url.pathname.slice(HOST_API.length + 1).split("/");
    const method = request.method;
    const head = segments[0];
    if (head === "token" && segments.length === 1 && method === "DELETE") return signIn.revoke(auth);
    if (head === "files" && segments.length === 1 && method === "GET") {
      // Once per build and one at a time, as a name's first read takes its whole bundle.
      const names = new Map<string, string | undefined>();
      for (const hash of new Set(store.files().map((f) => f.build))) names.set(hash, await buildName({ store, dataDir }, hash));
      return json({
        files: store.files().map((f) => {
          const build = store.build(f.build);
          return { ...entry(f), app: { did: f.did, name: names.get(f.build), src: build?.record.update ?? bundleUrl(f.build), bundle: bundleUrl(f.build) } };
        }),
      });
    }
    // The owner's agents (agents.ts).
    if (head === "logins" && segments.length === 1 && method === "GET") return json({ logins: agents.list() });
    if (head === "logins" && segments.length === 2 && method === "DELETE")
      return agents.end(segments[1]!) ? new Response(null, { status: 204, headers: cors() }) : fail(404, "no-login", "No agent is signed in here with that id.");

    const app = request.headers.get(APP_HEADER) ?? "";
    if (!parseDid(app)) return fail(400, "no-app", `Send ${APP_HEADER}: the DID of the app the shell runs.`);

    if (head === "actors" && segments.length === 1 && method === "GET") return json({ actors: store.files(app).map(entry) });
    if (head === "actors" && segments.length === 2 && method === "POST") {
      const className = segments[1]!;
      if (!CLASS_RE.test(className)) return fail(400, "bad-class", "Not a class name.");
      const hash = request.headers.get("x-alto-client-hash");
      if (!hash) return fail(400, "client-version", "Send x-alto-client-hash: the hash of the build the shell runs.");
      const build = await keptBuild({ store, dataDir }, hash);
      if (!build || build.did !== app) return fail(409, "bundle-unknown", "Send this build of the app first.", { hash });
      if (!build.record.backend?.classes.includes(className)) return fail(404, "no-class", `This app's backend has no class ${className}.`);
      if (url.searchParams.has("home")) {
        const home = store.homeFile(app);
        if (home) return json(entry(home), 200);
      }
      const at = now();
      const file: FileRow = {
        id: `${className}-${b64url(randomBytes(16))}`,
        did: app,
        className,
        build: hash,
        ran: null,
        ranMark: null,
        home: url.searchParams.has("home"),
        created: at,
        updated: at,
      };
      store.addFile(file);
      log(`created ${file.id} (${app})`);
      return json(entry(file), 201);
    }
    if (head === "bundles" && segments.length === 2 && method === "PUT") {
      const hash = segments[1]!;
      if (!BUNDLE_HASH.test(hash))
        return fail(400, "bad-hash", "A bundle's hash is its build hash (64 hex digits).");
      const bytes = await readBytes(request, MAX_BUNDLE_BYTES);
      if (!bytes) return fail(413, "too-big", `A bundle is at most ${MAX_BUNDLE_BYTES / 1024 / 1024} MB.`);
      try {
        const build = await keepBundle({ store, dataDir, now: now(), ...(options.lookup ? { lookup: options.lookup } : {}) }, app, hash, bytes);
        log(`kept ${app} ${build.record.version}${build.record.build !== undefined ? ` (${build.record.build})` : ""}`);
        return json({ hash, version: build.record.version, ...(build.record.build !== undefined ? { build: build.record.build } : {}) }, 201);
      } catch (e) {
        if (e instanceof DeployError) return fail(e.status, e.code, e.message);
        throw e;
      }
    }
    if (head === "error-reports" && segments.length === 1 && method === "POST") {
      const text = await readBytes(request, REPORTS_BYTES);
      if (!text) return fail(413, "too-big", "Send at most 256 KB of reports.");
      let reports: unknown;
      try {
        reports = (JSON.parse(new TextDecoder().decode(text)) as { reports?: unknown }).reports;
      } catch {
        reports = undefined;
      }
      if (!Array.isArray(reports)) return fail(400, "bad-reports", "Send { reports }.");
      const kept = reports.slice(0, 50).flatMap((r: Record<string, unknown>) => {
        if (!r || typeof r.code !== "string" || typeof r.message !== "string") return [];
        const count = typeof r.count === "number" && Number.isInteger(r.count) && r.count > 0 ? Math.min(r.count, 1_000_000) : 1;
        return [
          { code: r.code.slice(0, 64), message: r.message.slice(0, 2_000), count, ...(typeof r.route === "string" ? { route: r.route.slice(0, 512) } : {}) },
        ];
      });
      store.addReports(app, now(), kept);
      for (const r of kept) appLog.line(`page error in ${app}`, `${r.code}: ${r.message}${r.count > 1 ? ` (x${r.count})` : ""}`);
      return json({ kept: kept.length }, 202);
    }
    if (head === "actor" && segments.length >= 2) return whileValid(await actor(request, app, segments.slice(1)), () => store.token(auth.hash) !== undefined);
    return fail(404, "not-found", "Not a route of this host.");
  }

  const http = new Hono();
  http.get("/", async (c) => statusPage(store, origin, (await sessions.current(c.req.raw)) !== undefined));
  http.get(DISCOVERY_PATH, () => signIn.discovery());
  http.options(DISCOVERY_PATH, (c) => preflight(c.req.raw));
  http.get("/authorize", (c) => signIn.authorize(c.req.raw));
  http.post("/authorize", (c) => signIn.approve(c.req.raw));
  http.get("/login", (c) => signIn.login(c.req.raw));
  http.post("/login", (c) => signIn.loginAnswer(c.req.raw));
  http.post("/logout", (c) => signIn.logout(c.req.raw));
  // App tokens: the broker (/dbat/*) and the metadata that names it.
  for (const path of ["/.well-known/openid-configuration", "/.well-known/jwks.json", "/dbat/*"])
    http.all(path, async (c) => (await appTokens.route(c.req.raw)) ?? fail(404, "not-found", "Not a route of this host."));
  http.all(`${APP_API}/*`, (c) => door(c.req.raw));
  // Agents (agents.ts): their sign-in, the page the owner approves one on, and their calls to files.
  http.all("/api/auth/*", (c) => agents.route(c.req.raw));
  http.get("/device", (c) => agents.show(c.req.raw));
  http.post("/device", (c) => agents.approve(c.req.raw));
  http.post("/api/cloud/cli/token", (c) => agents.token(c.req.raw));
  http.all(`${AGENT_API}/*`, (c) => agentCall(c.req.raw));
  // A kept build, by its hash: the `bundle` (and, for an app with no update feed, the `src`) GET /files names, at the
  // path the shell takes as a signed bundle (files.ts bundlePath).
  http.get("/apps/:file", async (c) => {
    const m = /^(.+)\.wbn$/.exec(c.req.param("file"));
    const bundle = m && (await bundleForDownload({ store, dataDir }, m[1]!));
    if (!bundle) return fail(404, "no-bundle", "No such build here.");
    const headers = new Headers({ ...cors(), "content-type": "application/webbundle" });
    // HEAD describes the whole bundle. An If-Range validator can't match without an ETag or Last-Modified.
    const rangeHeader =
      c.req.method === "GET" && !c.req.raw.headers.has("if-range")
        ? c.req.raw.headers.get("range")
        : null;
    const { status, body, range } = rangeAnswer(rangeHeader, 200, bundle.size, headers);
    if (!body) return new Response(null, { status, headers });
    headers.set("cache-control", "public, max-age=31536000, immutable");
    if (c.req.method === "HEAD") return new Response(null, { status, headers });
    return new Response(range ? bundle.slice(range.start, range.end) : bundle, { status, headers });
  });
  http.options("/apps/:file", (c) => preflight(c.req.raw, "GET, HEAD"));
  http.options(`${HOST_API}/*`, (c) => preflight(c.req.raw));
  http.post(`${HOST_API}/token`, (c) => signIn.token(c.req.raw));
  http.all(`${HOST_API}/*`, async (c) => {
    const auth = await signIn.verify(c.req.raw);
    if (auth instanceof Response) return auth;
    return api(c.req.raw, auth);
  });
  http.notFound(() => fail(404, "not-found", "Not a route of this host."));
  http.onError((e) => {
    log("error", e);
    return fail(500, "host-error", "altod failed on this request; its log says why.");
  });

  return {
    origin,
    store,
    worker,
    fetch: (request: Request) => http.fetch(atOrigin(request, origin)),
    /** Wakes files for their schedules from now on: call it once the host is serving. */
    start: () => wakes.start(),
    /** For the server in front: an answer that failed, unless its sign-in ended or its box did (callFile logs that). */
    log: {
      error(line: string, e: unknown) {
        if (e !== SIGN_IN_ENDED && !(e instanceof SandboxError)) log(line, e);
      },
    },
    async close() {
      clearInterval(dropping);
      const remaining = [appLog, store, hold];
      try {
        // Its boxes stop under the handlers that run now; those schedules are tried again at the next start.
        const woken = wakes.stop();
        const stopped = await Promise.allSettled([worker.close(), woken]);
        for (const result of stopped) {
          if (result.status === "rejected") throw result.reason;
        }
        while (remaining.length) remaining.shift()!.close();
      } catch (e) {
        for (const resource of remaining) await closeAfterFailure(() => resource.close());
        throw e;
      }
    },
  };
}

// oxlint-disable-next-line no-control-regex -- control characters are what this finds.
const UNPRINTABLE = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/**
 * Text an app wrote, safe to print on the owner's terminal: control characters (escape sequences, a newline that would
 * start a forged log line) and bidi overrides shown as escapes.
 */
export function printable(text: string): string {
  return text.replace(UNPRINTABLE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/**
 * The lines apps write to altod's log, each after whose it is (`from`). Past LOG_BYTES in LOG_MS the rest of `from`'s
 * are dropped, and one line then says how many: nothing trims the log, and an app may print in a loop.
 */
function createAppLog(log: (line: string) => void) {
  const recent = new Map<string, { left: number; dropped: number; timer: NodeJS.Timeout }>();
  const end = (from: string) => {
    const { dropped, timer } = recent.get(from)!;
    clearTimeout(timer);
    recent.delete(from);
    if (dropped > 0) log(`${from}: ${dropped} more line${dropped === 1 ? "" : "s"} left out: at most ${LOG_BYTES / 1024} KB is logged in ${LOG_MS / 60_000} minutes.`);
  };
  return {
    line(from: string, line: string) {
      let r = recent.get(from);
      if (!r) recent.set(from, (r = { left: LOG_BYTES, dropped: 0, timer: setTimeout(end, LOG_MS, from).unref() }));
      const text = `${from}: ${line.length > LOG_LINE ? `${line.slice(0, LOG_LINE)} [cut at ${LOG_LINE} characters]` : line}`;
      if (r.dropped === 0) r.left -= Buffer.byteLength(`[altod] ${printable(text)}\n`);
      if (r.left < 0) r.dropped++;
      else log(text);
    },
    /** Says now what was left out: altod is stopping. */
    close() {
      for (const from of [...recent.keys()]) end(from);
    },
  };
}

/** An error, safe to print: its message, which an app may have written, on one line, and its stack's own lines as they are. */
function printableError(e: unknown): string {
  if (!(e instanceof Error)) return printable(String(e));
  const { message, stack = "", cause } = e;
  const text = stack.includes(message) ? stack.replace(message, () => printable(message)) : printable(`${String(e)} ${stack}`);
  return text.split("\n").map(printable).join("\n") + (cause === undefined ? "" : `\ncaused by ${printableError(cause)}`);
}

/**
 * The request as made to this host's own origin. Behind a proxy (tailscale serve, Caddy) altod sees plain http and
 * whatever Host the proxy or the caller sent; the host is only ever its --origin, so nothing (the app tokens' issuer,
 * the broker's own-shell check) takes its address from the request.
 */
function atOrigin(request: Request, origin: string): Request {
  const url = new URL(request.url);
  if (url.origin === origin) return request;
  const body = request.method === "GET" || request.method === "HEAD" ? null : request.body;
  return new Request(`${origin}${url.pathname}${url.search}`, {
    method: request.method,
    headers: request.headers,
    body,
    signal: request.signal,
    redirect: "manual",
    ...(body ? { duplex: "half" } : {}),
  } as RequestInit);
}

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(cors())) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function preflight(request: Request, methods = "GET, HEAD, POST, PUT, PATCH, DELETE"): Response {
  const asked = request.headers.get("access-control-request-headers") ?? "";
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": methods,
      // Authorization isn't covered by "*": name what the request asks for.
      ...(asked && asked.length <= 2048 ? { "access-control-allow-headers": asked } : {}),
      ...(request.headers.get("access-control-request-private-network") === "true" ? { "access-control-allow-private-network": "true" } : {}),
      "access-control-max-age": "600",
      vary: "access-control-request-headers, access-control-request-private-network",
    },
  });
}

function statusPage(store: Store, origin: string, signedIn: boolean): Response {
  const host = new URL(origin).host;
  const files = store.files().length;
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>altod</title><style>
      :root { color-scheme: dark; } body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #000; color: #ededed; font: 300 15px/1.6 ui-sans-serif, system-ui, sans-serif; }
      main { width: min(420px, calc(100vw - 48px)); } .label { font: 11px ui-monospace, Menlo, monospace; text-transform: uppercase; letter-spacing: 0.06em; color: #929292; }
      h1 { font-size: 22px; font-weight: 300; margin: 12px 0; } p { color: #b7b7b7; } code { font-family: ui-monospace, Menlo, monospace; color: #ededed; }
      button { height: 44px; padding: 0 16px; border-radius: 4px; font: inherit; cursor: pointer; background: transparent; color: #ededed; border: 1px solid rgb(255 255 255 / 0.18); }
      button:hover { background: rgb(255 255 255 / 0.06); } button:focus-visible { outline: 2px solid #ededed; outline-offset: 2px; }
    </style></head><body><main><p class="label">altod / ${esc(host)}</p><h1>An Alto host is running here.</h1>
    <p>In Alto, open Manage accounts, choose Add account, then Custom, and type <code>${esc(origin)}</code>. You'll approve it here with this host's password.</p>
    <p>${files} live file${files === 1 ? "" : "s"}.</p>
    ${
      signedIn
        ? `<p>You're signed in on this host's pages, so apps you open in Alto get their tokens from here.</p><form method="post" action="/logout"><button type="submit">Sign out here</button></form>`
        : ""
    }</main></body></html>`,
    {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
        "cache-control": "no-store",
      },
    },
  );
}
