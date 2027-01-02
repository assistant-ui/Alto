// altod: an Alto host (Alto spec 08-live-workers.md, "Other hosts") for one owner's own machine. It answers the
// shell's alto-host/v1 wire: its own sign-in (signin.ts), the builds it keeps (bundles.ts), and each LiveWorker file,
// which runs in a Pinboard instance with a walled box of its own (files.ts).
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createWorker, upgradeResponse } from "@assistant-ui/pinboard";
import { SandboxError } from "@assistant-ui/pinboard/sandbox";
import { Hono } from "hono";
import { createAgentFiles } from "./agent-files.ts";
import { createAlone } from "./alone.ts";
import { createAgents, signInEnded } from "./agents.ts";
import { boxRequests, INTERNAL, SIGN_IN_ENDED, whileValid, type Caller } from "./box-requests.ts";
import { buildName, bundleForDownload, keepBundle, keptBuild, runnableBuild } from "./bundles.ts";
import { altodCommand } from "./commands.ts";
import { withPlainCookies } from "./cookies.ts";
import { createAppTokens } from "./dbat.ts";
import { b64url, replayStore } from "./dpop.ts";
import { systemLookup, type Lookup } from "./egress.ts";
import {
  DEFAULT_STORAGE_MB,
  boxLog,
  checkColdData,
  fileObject,
  wakeDetail,
  type ActiveFile,
  type BoxLimits,
  type FilesOptions,
} from "./files.ts";
import { FileError, boxDir, hostDir, removeFolder } from "./file-database.ts";
import { AGENT_HEADER, CAPACITY_REFUSAL, HOST_CALL_HEADER, REFUSAL_HEADER, SCREEN_BUILD_HEADER, atOrigin, cors, fail, json, preflight, readBytes } from "./http.ts";
import {
  AGENT_CALL_MS,
  AGENT_NAME,
  APP_HEADER,
  BLOB_LIMITS,
  BUNDLE_HASH,
  DISCOVERY_PATH,
  DeployError,
  HOST_API,
  MAX_ANSWER,
  MAX_BUNDLE_BYTES,
  TokenError,
  appPreflight,
  bearerOf,
  bridgeSocket,
  cliUrlApp,
  directAppOrigin,
  hearsWhy,
  heldAnswer,
  hostOrigin,
  isStatewireDial,
  movedSince,
  parseDid,
  parseHostLiveWorkerId,
  parseLiveWorkerId,
  rangeAnswer,
  readErrorReports,
  refusalOf,
  rpcAnswerOf,
  shellOnlyCall,
  textUpTo,
  toolCallOf,
  withAppCors,
  type DbatClaims,
  type PageSocket,
} from "./kit.ts";
import type { AltodOptions, HostedFile, TakenFile, UnstableCaller } from "./public.ts";
import { createAppLog, printable, printableError, type FileLog } from "./log.ts";
import { AUTHORIZE_PATH, DEVICE_PATH, statusPage } from "./pages.ts";
import { createSessions } from "./session.ts";
import { createSignIn, type Authorized } from "./signin.ts";
import { ROLE_CAP_HEADER, roleCapOf } from "../../protocol/src/cloud-headers.ts";
import { SCREEN_ONLY, screenRefusal, screenRoute } from "../../protocol/src/screen-calls.ts";
import { fileBuilds } from "./file-builds.ts";
import { fileMinute, holdFolder, openStore, type FileRow } from "./store.ts";
import { checkPlace, storePath } from "./data-folder.ts";
import { LinkedBoxDatabase } from "./sqlite-pages.ts";
import { createMoves } from "./moved.ts";
import { Withdrawn } from "./withdrawn.ts";
import { createUpdates, holdOf, type NotStarted } from "./updates.ts";
import { createWakes, type NotWoken, type WakeDetail } from "./wakes.ts";

/** What the published options leave out (index.ts): for `altod start`, and for trying altod. */
interface StartOptions extends AltodOptions {
  /** `altod start` runs an empty box after taking the folder lock, before the store runs migrations. */
  checkBoxes?: (limits: BoxLimits) => Promise<void>;
  sweepIntervalMs?: number;
  followMs?: number;
  buildIdleMs?: number;
  lookup?: Lookup;
  now?: () => number;
}

export const DEFAULT_MAX_BOXES = 32;
/** callMs: a call past it stops the file's box for everyone on it. An agent's tool call has longer (toolCall). */
export const DEFAULT_LIMITS: BoxLimits = { callMs: 30_000, memoryMb: 384 };
/** The cloud's cap on an RPC's body. */
const RPC_BYTES = 1024 * 1024;
/** The most of a request the host reads for a file's own fetch(). */
const FETCH_BYTES = 16 * 1024 * 1024;
const REPORTS_BYTES = 256 * 1024;
/** The most files woken at once for their schedules. One box slot is left to people's calls. */
const WAKES_AT_ONCE = 4;
const USER_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const CLASS_RE = /^[A-Z][A-Za-z0-9_]{0,63}$/;
/** Where kept builds are, each at <hash>.wbn. */
const BUNDLES = "/apps/";
/** The door for an app's own calls, with its app token (the spec: `/api/cloud/app/v1/…` on every host). */
const APP_API = "/api/cloud/app/v1";
/** The door for an agent's calls to a file, with its login's app token: the address Alto's CLI gives a file on any host. */
const AGENT_API = "/api/cloud/cli/app";

/** Whether a path inside a file is under its MCP server's segment, /mcp, in any case or percent-encoding (the cloud's isMcpPath). */
function isMcpPath(first: string): boolean {
  try {
    return decodeURIComponent(first).toLowerCase() === "mcp";
  } catch {
    return false;
  }
}
/** Why this Node can't run boxes, or undefined: the kit's storage in a box uses node:sqlite as Node 24 has it. */
function nodeTooOld(version = process.versions.node): string | undefined {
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

export async function createAltod(options: StartOptions) {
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

async function startAltod(options: StartOptions, startup: AsyncDisposableStack) {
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
  const onAppLog = options.onLog ?? appLog.line;
  // Apart from what the app prints, which would hide why its schedules failed.
  const scheduleError = (id: string, line: string) => appLog.line(`schedule error in ${id}`, line);
  const maxBoxes = options.maxBoxes ?? DEFAULT_MAX_BOXES;
  const { dataDir, unstable_owner: program } = options;
  if (program && !USER_ID.test(program.id)) throw new Error("unstable_owner.id is 1 to 128 letters, digits and . _ : - characters.");
  // A folder with files and no database has lost it: a new one would hide them.
  const first = program && !["boxes", "host", "builds"].some((name) => existsSync(join(dataDir, name)));
  const noOwner = new Error(
    program
      ? `altod's database is missing in ${dataDir}, which holds files. Restore the whole folder from a backup.`
      : `altod has no owner in ${dataDir}. Run: ${altodCommand("init", dataDir)}`,
  );
  if (first) mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const path = storePath(dataDir);
  // Held before anything there is opened; a folder without a host gets no lock file.
  checkPlace(path, first ? undefined : noOwner);
  const hold = holdFolder(dataDir);
  startup.defer(() => hold.close());
  if (options.checkBoxes) await options.checkBoxes(limits);
  const onLog = options.onLog ?? ((file: string, line: string) => log(`${file}: ${line}`));
  const store = openStore(path, first ? undefined : noOwner, true, onLog);
  startup.defer(() => store.close());
  if (program) {
    // No password matches an empty hash (checkPassword), should this folder be served without the program.
    store.createOwner({ id: program.id, name: program.name, password: "" });
    const { id, name } = store.owner()!;
    if (id !== program.id) throw new Error(`The files in ${dataDir} belong to the user id ${id}, not ${program.id}.`);
    if (name !== program.name) store.renameOwner(program.name);
  }
  if (!store.owner()) throw noOwner;
  const activeFiles = new Map<string, ActiveFile>();
  const deletions = new Map<string, Promise<void>>();
  const unarmed = new Set<string>();
  const alone = createAlone(limits.callMs);
  const agentFilesAtOnce = Math.max(1, Math.floor(maxBoxes / 4));
  const agentFiles = createAgentFiles(agentFilesAtOnce, limits.callMs);
  const restores: FilesOptions["restores"] = new Map();
  const wakes = createWakes({
    now,
    atOnce: Math.max(1, Math.min(WAKES_AT_ONCE, maxBoxes - 1)),
    read: async (id) => {
      await alone.free(id);
      const file = store.file(id);
      // A retry runs while serving. Waiting for a SQLite lock would hold up every request.
      if (file && unarmed.has(id)) return readSchedules(file, 0);
    },
    wake: wakeFile,
    log,
    scheduleError,
  });
  const moves = createMoves({ store, lookup: options.lookup ?? systemLookup, now, log });
  const updates = createUpdates({
    store,
    moves,
    dataDir,
    now,
    ...(options.lookup ? { lookup: options.lookup } : {}),
    alone,
    async close(id) {
      const file = activeFiles.get(id);
      await file?.close();
      return file !== undefined;
    },
    check: (file) => checkColdData(openOptions, file),
    start: startUpdated,
    changed: reread,
    mode: program?.updates,
    keepsCopy: program?.keepsUpdateCopy,
    onProblem: program?.onUpdateProblem,
    log,
    everyMs: options.followMs,
    buildIdleMs: options.buildIdleMs,
  });
  /** Takes a file out of what runs: its box, its wakes and what altod notes of it while it runs. */
  async function stopFile(id: string) {
    wakes.gone(id);
    unarmed.delete(id);
    restores.delete(id);
    await activeFiles.get(id)?.close();
    await updates.forget(id);
  }
  const finishDeletion = (id: string) => alone.run(id, () => removeFile(id), true);
  async function removeFile(id: string) {
    if (!parseHostLiveWorkerId(id)) throw new Error("Invalid file id in the deletion queue.");
    await stopFile(id);
    await removeFolder(boxDir(dataDir, id));
    await removeFolder(hostDir(dataDir, id));
    store.finishFileDeletion(id);
  }
  for (const id of store.pendingFileDeletions()) {
    try {
      await finishDeletion(id);
    } catch (e) {
      log(`could not finish deleting ${id}: ${String(e)}`);
    }
  }
  const sessions = createSessions({ store, now });
  const appTokens = await createAppTokens({ store, origin, sessions, lookup: options.lookup ?? systemLookup, now });
  // Each app's page origins, as its tokens named them at the door: kept while this process runs, and learned again
  // from the first call after a restart, before that call starts the file's box.
  const appOrigins = new Map<string, Set<string>>();
  const seenOrigin = (did: string, from: string) => {
    const app = store.keptDid(did);
    let seen = appOrigins.get(app);
    if (!seen) appOrigins.set(app, (seen = new Set()));
    seen.add(from);
  };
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
  const openOptions = { dataDir, unarmed, onLog, ...(program?.sealKey ? { sealKey: program.sealKey } : {}) };
  const hostCallSecret = b64url(randomBytes(32));
  const worker = createWorker({
    hosts: {
      "/file": {
        object: fileObject({
          ...openOptions,
          store,
          activeFiles,
          origin,
          now,
          limits,
          storageBytes: options.storageBytes ?? DEFAULT_STORAGE_MB * 1024 * 1024,
          ...(options.lookup ? { lookup: options.lookup } : {}),
          onAppLog,
          onScheduleError: options.onLog ?? scheduleError,
          setWake: wakes.set,
          onWoke: wakes.woke,
          restores,
          onStarted: wakes.started,
          hostCallSecret,
          ...(program?.hostCall ? { hostCall: program.hostCall } : {}),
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
  const scheduleOptions = { store, dataDir, now, setWake: wakes.set, unarmed, restores };
  const { readSchedules, classGone, settle, settledFile, checkCall } = fileBuilds(scheduleOptions, wakes, alone, moves);
  await updates.settle();
  for (const { id } of store.files()) await reread(id);

  /** Reads which build a file's data is from and its next schedule again. */
  async function reread(id: string) {
    const file = store.file(id);
    if (!file) return;
    unarmed.add(id);
    const failed = await readSchedules(file);
    wakes.readEnded(id, failed);
    return failed;
  }

  /** An update's start of a file on its new build, while every other call waits. */
  async function startUpdated(id: string): Promise<NotStarted | undefined> {
    const res = await sendToFile(id, new Request(`${INTERNAL}/${id}/control/start`, { method: "POST" }), { ended: () => undefined });
    if (res.ok) return;
    if (res.headers.get(REFUSAL_HEADER) === CAPACITY_REFUSAL) return { why: `all ${maxBoxes} box slots are in use (--max-boxes).`, bad: false };
    const { message, bad } = (await res.json().catch(() => ({}))) as { message?: string; bad?: boolean };
    return { why: message ?? `its box answered ${res.status}.`, bad: bad === true };
  }

  /** Every call to a file. One whose answer breaks off midway says so in the file's log. */
  const callFile = (id: string, request: Request, by: Caller): Promise<Response> =>
    alone.call(id, async () => {
      if (!store.updateUnderWay(id)) return sendToFile(id, request, by);
      return fail(503, "update-unfinished", "An update of this file failed, and altod couldn't put it back as it was yet; its log says why.");
    });

  async function sendToFile(id: string, request: Request, { ended, host }: Caller): Promise<Response> {
    // The sign-in can end and the file can change while we check its build or read the body, which can take minutes.
    // Recheck both before Pinboard takes a slot.
    const refused = ended();
    if (refused) return refused;
    const file = store.file(id);
    const gone = classGone(file);
    if (gone) return gone;
    // An open file must check its own database identities and stop its box if they changed.
    if (file && !activeFiles.has(id)) {
      try {
        checkColdData(openOptions, file);
      } catch (e) {
        if (e instanceof FileError) return fail(e.status, e.code, e.message);
        // Leave links and filesystem errors to the normal open path.
        if (!(e instanceof LinkedBoxDatabase) && !(e instanceof Error && "syscall" in e)) throw e;
      }
    }
    // The one place that says a call is the owner program's own.
    request.headers.delete(HOST_CALL_HEADER);
    if (host) request.headers.set(HOST_CALL_HEADER, hostCallSecret);
    const res = await worker.fetch(request);
    if (!res.body) return whileValid(res, ended, request.method);
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    void res.body.pipeTo(writable).catch((e: unknown) => {
      // A box altod stopped (its file deleted or moved to a new build) is no fault.
      if (e instanceof SandboxError && e.code !== "stopped") appLog.line(id, `an answer was cut short: ${boxLog(e)}`);
    });
    return whileValid(new Response(readable, res), ended, request.method);
  }

  /** Runs a file's due schedules, on the build it has. */
  async function wakeFile(id: string): Promise<NotWoken | undefined> {
    const file = await settledFile(id);
    const refused = file instanceof Response;
    // Restoring the note can arm an overdue wake before the shell has checked the build's files.
    if (!refused && !activeFiles.has(id) && !(await runnableBuild({ store, dataDir }, file.build)))
      return { why: "This file's build isn't on this host any more." };
    const call = new Request(`${INTERNAL}/${id}/control/wake`, { method: "POST" });
    const detail: WakeDetail = {};
    const res = refused ? file : await wakeDetail.run(detail, callFile, id, call, { ended: () => undefined });
    if (res.ok) return;
    const { message } = (await res.json().catch(() => ({}))) as { message?: string };
    // Deleted meanwhile.
    if (!store.file(id)) return;
    if (res.headers.get(REFUSAL_HEADER) === CAPACITY_REFUSAL) return { why: `all ${maxBoxes} box slots are in use (--max-boxes).`, busy: true };
    return { ...detail, why: message ?? `its box answered ${res.status}.` };
  }

  const { toApp, fromBoxes } = boxRequests(maxBoxes, callFile);
  const entry = (f: FileRow) => ({
    id: f.id,
    name: f.className,
    ...(f.initialTitle && { initialTitle: f.initialTitle }),
    role: "owner" as const,
    ...(f.home ? { home: true as const } : {}),
    updated: fileMinute(f.updated),
  });
  const bundleUrl = (hash: string) => `${origin}${BUNDLES}${hash}.wbn`;
  /**
   * A kept build, by its hash: the `bundle` (and, for an app with no update feed, the `src`) GET /files names, at the
   * path the shell takes as a signed bundle (workers/dashboard/src/files/file-app.ts bundlePath). Anyone may read it.
   */
  async function bundle(request: Request): Promise<Response> {
    const m = /^(.+)\.wbn$/.exec(new URL(request.url).pathname.slice(BUNDLES.length));
    const kept = m && (await bundleForDownload({ store, dataDir }, m[1]!));
    if (!kept) return fail(404, "no-bundle", "No such build here.");
    const headers = new Headers({ ...cors(), "content-type": "application/webbundle" });
    // HEAD describes the whole bundle. An If-Range validator can't match without an ETag or Last-Modified.
    const rangeHeader = request.method === "GET" && !request.headers.has("if-range") ? request.headers.get("range") : null;
    const { status, body, range } = rangeAnswer(rangeHeader, 200, kept.size, headers);
    if (!body) return new Response(null, { status, headers });
    headers.set("cache-control", "public, max-age=31536000, immutable");
    if (request.method === "HEAD") return new Response(null, { status, headers });
    return new Response(range ? kept.slice(range.start, range.end) : kept, { status, headers });
  }

  const hostName = new URL(origin).host;

  async function actor(request: Request, app: string, segments: string[], by: Caller): Promise<Response> {
    const id = segments[0] ?? "";
    // A file that is only shown (a picture of it, a file another app shows) runs as a viewer at most, and not as its
    // owner for this host's own calls. An app's own token says so itself (`by.cap`: DbatClaims.cap), so its page
    // can't leave it out; the request's own word only lowers, so any caller may send it.
    const cap = by.screen ? "viewer" : (by.cap ?? roleCapOf(request));
    if (by.screen) {
      const own = ownId(by.screen.file ?? "");
      if (own !== id || !screenRoute(own, request.method, `/actor/${segments.join("/")}`) || new URL(request.url).search || isUpgrade(request)) return fail(403, "screen-call", SCREEN_ONLY);
    }
    if (segments.length === 2 && segments[1] === "_delete" && request.method === "POST") {
      if (cap) return fail(403, "read-only", "This file is shown inside another app, read-only.");
      if (by.agent) return fail(403, "forbidden", "An agent can't delete a file.");
      if (!parseHostLiveWorkerId(id) || !store.beginFileDeletion(id, app)) return fail(404, "no-actor", "There's no such live file here.");
      let deletion = deletions.get(id);
      if (!deletion) {
        deletion = finishDeletion(id)
          .then(() => log(`deleted ${id} (${app})`))
          .finally(() => deletions.delete(id));
        deletions.set(id, deletion);
      }
      await deletion;
      return json({ deleted: true });
    }
    const row = parseHostLiveWorkerId(id) ? store.file(id) : undefined;
    // Another app's file is no file at all to this one.
    if (!row || row.did !== app) return fail(404, "no-actor", "There's no such live file here.");
    const rest = segments.slice(1);
    const first = rest[0] ?? "";
    const method = request.method;
    if (first.startsWith("_")) {
      if (rest.length !== 1) return fail(404, "not-found", "Not a call of this host.");
      switch (first) {
        case "_info": {
          if (method !== "GET") return fail(405, "method", "GET.");
          const file = await settle(id);
          if (!file) return fail(404, "no-actor", "There's no such live file here.");
          const running = store.build(file.build)?.record;
          const hold = holdOf(store, file);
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
            ...(hold ? { held: { upTo: hold.upTo, since: hold.at } } : {}),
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
          // A screen's call moves its file to no build: below.
          const refused = by.screen ? undefined : await checkBuild(id, request, by, !cap);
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
          if (by.screen) {
            const file = await settledFile(id);
            const gone = await runsOwnBuild(file);
            if (gone) return gone;
            const no = screenRefusal(store.build((file as FileRow).build)!.record, by.screen.hash, { type: by.screen.type, action: by.screen.action, method: body.method });
            if (no) return fail(no.status, no.error, no.message);
          }
          const call = new Request(`${INTERNAL}/${id}/control/rpc`, {
            method: "POST",
            headers: { "content-type": "application/json", ...(cap ? { [ROLE_CAP_HEADER]: cap } : {}), ...(by.screen ? { [SCREEN_BUILD_HEADER]: by.screen.hash } : {}), ...(by.agent ? { [AGENT_HEADER]: by.agent } : {}) },
            body: JSON.stringify({ method: body.method, args: Array.isArray(body.args) ? body.args : [] }),
          });
          return fromBoxes(await callFile(id, call, by));
        }
        case "_delete":
          return fail(405, "method", "POST.");
        default:
          return fail(404, "not-on-host", `${first} isn't on this host.`);
      }
    }
    if (by.agent && (isMcpPath(first) || (first === "agent" && rest.length === 1 && store.build(row.build)?.record.mcp))) {
      const file = await settledFile(id);
      return file instanceof Response ? file : mcpCall(request, file, rest, by);
    }
    // The program's own calls and its owner's, which nothing else here makes (asOwner). As an agent's, they run on the file's
    // build, whatever build they name, and move it to none.
    if (by.inProcess && !cap && isMcpPath(first)) {
      const file = await settledFile(id);
      return file instanceof Response ? file : mcpCall(request, file, rest, by);
    }
    if (isMcpPath(first)) return fail(404, "no-mcp", by.inProcess ? "A call that only shows a file doesn't reach its MCP server." : "This host serves a file's MCP to signed-in agents only (alto attach).");
    if (isUpgrade(request)) return noSockets();
    const refused = await checkBuild(id, request, by, !cap);
    if (refused) return refused;
    return toApp(request, id, rest, FETCH_BYTES, { ...by, cap });
  }

  /** Why a file's own build can't run a call that moves it to no other, or undefined. */
  async function runsOwnBuild(file: FileRow | Response): Promise<Response | undefined> {
    if (file instanceof Response) return file;
    if (await runnableBuild({ store, dataDir }, file.build)) return undefined;
    return fail(409, "build-gone", "The files of this file's build are gone from this host. Open the file in Alto, which sends the build again.");
  }

  /** Why a call can't run (checkCall). In process, an agent's runs on the file's own build, and so does one that names none. */
  async function checkBuild(id: string, request: Request, by: Caller, isOwner: boolean): Promise<Response | undefined> {
    if (by.inProcess && (by.agent || !request.headers.has("x-alto-client-hash"))) return runsOwnBuild(await settledFile(id));
    return checkCall(id, request, isOwner);
  }

  const isUpgrade = (request: Request) => (request.headers.get("upgrade") ?? "").toLowerCase() === "websocket";
  const noSockets = () => fail(501, "no-sockets", "This host opens live sockets to a file's Statewire only.");

  /**
   * An app's own call to one of its files, from its frame with its app token (@alto-os/sdk directBackend): what
   * actor() answers the shell, for the token's app alone, readable by that app's origin only.
   */
  async function door(request: Request): Promise<Response> {
    if (request.method === "OPTIONS") return appPreflight(request, appTokens.sandboxes);
    const from = await appCaller(request);
    if (from instanceof Response) return from;
    const { claims, appOrigin, call } = from;
    const ended = () => (claims.exp * 1000 > now() ? undefined : fail(401, "bad-token", "This app token has expired."));
    return withAppCors(await actor(request, store.keptDid(claims.aud), call, { ended, cap: claims.cap, screen: claims.screen }), appOrigin);
  }

  /** Whose an app's own call is, and the file and path it asks (`call`), or the refusal. */
  async function appCaller(request: Request): Promise<{ claims: DbatClaims; appOrigin: string; call: string[] } | Response> {
    const appOrigin = directAppOrigin(request, appTokens.sandboxes);
    if (!appOrigin) return Response.json({ error: "not-an-app", message: "Only an app's own page calls here, with its app token." }, { status: 403 });
    const answer = (res: Response) => withAppCors(res, appOrigin);
    let claims: DbatClaims;
    try {
      claims = await appTokens.verify(bearerOf(request) ?? "");
    } catch (e) {
      if (!(e instanceof TokenError)) throw e;
      return answer(fail(401, "bad-token", e.message));
    }
    // Only from the origin the broker handed it to: the browser's Origin, which a page can't set.
    if (request.headers.get("origin") !== claims.origin) return answer(fail(403, "wrong-origin", "This token was handed to another origin."));
    seenOrigin(claims.aud, claims.origin);
    const path = new URL(request.url).pathname.slice(APP_API.length);
    if (shellOnlyCall(path, request.method))
      return answer(fail(403, "shell-only", "Only Alto itself deletes, restores and shares files, opens them to the web and manages their agents."));
    const segments = path.slice(1).split("/");
    if (segments[0] !== "actor" || segments.length < 3) return answer(fail(404, "not-found", "This host answers an app's own calls to its files only."));
    const id = ownId(segments[1]!);
    if (!id) return answer(fail(404, "no-actor", "There's no such live file here."));
    return { claims, appOrigin, call: [id, ...segments.slice(2)] };
  }

  /**
   * An app's page opens a live connection to one of its files: with a token that is good here, each thing it sends is a
   * call through the door above, with all its checks (the kit's bridgeSocket). Without one, it hears why.
   */
  async function dialed(request: Request): Promise<Response> {
    const from = await appCaller(request);
    const protocol = "statewire.v1";
    if (from instanceof Response) {
      if (!hearsWhy(request)) return from;
      const { packet, close } = await refusalOf(from);
      return upgradeResponse({
        protocol,
        // Nothing it says is read.
        maxPayload: 1024,
        handler(ws) {
          ws.send(packet);
          ws.close(close, "refused");
        },
      });
    }
    return upgradeResponse({
      protocol,
      // A file's whole state is one message, mostly JSON, and the line to somebody's own computer may be slow.
      compress: true,
      handler(ws) {
        const socket: PageSocket = {
          send: (data) => ws.send(data),
          sendPart: (bytes, fin) => ws.send(bytes, { binary: false, fin }),
          close: (code, reason) => ws.close(code, reason),
          terminate: () => ws.terminate(),
          get bufferedAmount() {
            return ws.bufferedAmount;
          },
        };
        const page = bridgeSocket(socket, request, bearerOf(request), { app: from.claims.aud, file: from.call[0]! }, door);
        ws.on("message", (data, binary) => page.message(binary ? undefined : data.toString()));
        ws.on("close", () => page.closed());
      },
    });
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
    const asked = id ? store.file(id) : undefined;
    // Another app's file, or its own under another app's name, is no file at all to it.
    if (!asked || asked.did !== agent.app || store.keptDid(cliUrlApp(request.url) ?? "") !== agent.app) return fail(404, "no-actor", "There's no such live file here.");
    const path = rest.join("/");
    if (path !== "agent" && !isMcpPath(rest[0] ?? "")) return fail(404, "not-on-host", "An agent reaches a file's /agent and /mcp on this host, nothing else of it.");
    const file = await settledFile(asked.id);
    if (file instanceof Response) return file;
    return mcpCall(request, file, rest, { ended: () => (agent.live() ? undefined : signInEnded()), agent: agent.agent });
  }

  /** A call to a file's /agent or /mcp, an agent's or the program's, on the build the file is on. */
  async function mcpCall(request: Request, file: FileRow, rest: string[], by: Caller): Promise<Response> {
    const path = rest.join("/");
    if ((path !== "agent" && path !== "mcp") || !store.build(file.build)?.record.mcp) return fail(404, "no-mcp", "This app serves no MCP here (alto.mcp, at /mcp).");
    if (path === "agent") return request.method === "GET" ? json({ surface: "mcp" }) : fail(405, "method", "GET.");
    if (isUpgrade(request)) return noSockets();
    const gone = await runsOwnBuild(file);
    if (gone) return gone;
    const res = await toolCall(request, file.id, by, (asked, caller) => toApp(asked, file.id, rest, RPC_BYTES, caller));
    // The app's answer on this host's own origin sets no cookie there, and nothing keeps it (the cloud's sealAnswer).
    res.headers.delete("set-cookie");
    res.headers.set("cache-control", "no-store");
    res.headers.set("x-content-type-options", "nosniff");
    return res;
  }

  /**
   * `send`s an MCP message to the app. A tool call may run as long as in the cloud, and its answer goes on as the cloud's
   * (heldAnswer) once the client has waited ten seconds for it to begin. One that begins sooner passes as it comes.
   * An agent's waits first while its others run in as many files as one agent gets, and is told so if that doesn't end.
   */
  async function toolCall(request: Request, id: string, by: Caller, send: (request: Request, by: Caller) => Promise<Response>): Promise<Response> {
    if (request.method !== "POST") return send(request, by);
    const bytes = await readBytes(request, RPC_BYTES);
    if (!bytes) return fail(413, "too-big", "Request bodies are capped at 1 MB.");
    const { url, method, headers } = request;
    const again = new Request(url, { method, headers, body: bytes });
    const message = new TextDecoder().decode(bytes);
    const call = toolCallOf(message);
    if (!call) return send(again, by);
    const callMs = Math.max(AGENT_CALL_MS, limits.callMs);
    // The end of the call's time, or of the client's wait.
    const over = new AbortController();
    let held = false;
    let begun: Response | undefined;
    const run = async () => {
      const ended = by.agent ? await agentFiles.begin(by.agent, id) : () => {};
      if (!ended) {
        const text = `Your tool calls already run in ${agentFilesAtOnce} files here, as many at once as one agent gets. This one didn't run: try it again once another has ended.`;
        return Response.json({ jsonrpc: "2.0", id: call.id, result: { content: [{ type: "text", text }], isError: true } });
      }
      const timer = setTimeout(() => over.abort(new Error("the call's time was over")), callMs);
      try {
        // Its client can leave while it waits: then it doesn't run.
        over.signal.throwIfAborted();
        request.signal.throwIfAborted();
        const res = await send(again, { ...by, callMs });
        if (held) {
          const text = await textUpTo(res, MAX_ANSWER, over.signal);
          if (text === undefined) throw new Error(`the answer was over ${MAX_ANSWER / 1024 / 1024} MB`);
          return Response.json(rpcAnswerOf(text, res.headers.get("content-type"), call.id) ?? null);
        }
        if (res.body) {
          // It runs until its answer has ended.
          const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
          void res.body.pipeTo(writable).catch(() => {}).finally(ended);
          begun = new Response(readable, res);
        } else begun = res;
        return new Response();
      } finally {
        clearTimeout(timer);
        if (!begun?.body) ended();
      }
    };
    const whole = run();
    const waited = await heldAnswer(message, headers.get("accept"), whole, (e) => log(`an agent's tool call had no answer: ${printable(e instanceof Error ? e.message : String(e))}`));
    held = true;
    if (begun) return begun;
    waited.headers.set("x-accel-buffering", "no");
    return whileValid(waited, by.ended, "POST", () => over.abort(new Error("its client went away")));
  }

  /** A shell's call, as its sign-in says (signIn.verify). */
  async function shellCall(request: Request, auth: Authorized): Promise<Response> {
    if (request.method === "DELETE" && new URL(request.url).pathname === `${HOST_API}/token`) return signIn.revoke(auth);
    return api(request, request.headers.get(APP_HEADER) ?? "", { ended: () => (store.token(auth.hash) ? undefined : signIn.ended()) });
  }

  /** A call on alto-host/v1 for the files of `app`, "" where it names none. */
  async function api(request: Request, did: string, by: Caller): Promise<Response> {
    const url = new URL(request.url);
    // Raw segments: ids, classes and hashes are checked against patterns with no escapes in them.
    const segments = url.pathname.slice(HOST_API.length + 1).split("/");
    const method = request.method;
    const head = segments[0];
    const { ended } = by;
    if (head === "files" && segments.length === 1 && method === "GET") {
      // The shell needs the listed bundle before it can make a call that would settle the file.
      for (const id of [...unarmed]) await settle(id);
      const rows = store.files();
      // Once per build and one at a time, as a name's first read takes its whole bundle.
      const names = new Map<string, string | undefined>();
      for (const hash of new Set(rows.map((f) => f.build))) names.set(hash, await buildName({ store, dataDir }, hash));
      const builds = new Map([...names].map(([hash, name]) => {
        const bundle = bundleUrl(hash);
        return [hash, { name, src: store.build(hash)?.record.update ?? bundle, bundle }];
      }));
      return json({
        files: rows.map((f) => {
          const did = store.newestDid(f.did);
          const src = store.build(f.build)?.record.identity.id === did ? undefined : store.movedFeed(f.did);
          return { ...entry(f), app: { did, ...builds.get(f.build)!, ...(src ? { src } : {}) } };
        }),
      });
    }
    // The owner's agents (agents.ts).
    if (head === "logins" && segments.length === 1 && method === "GET") return json({ logins: agents.list() });
    if (head === "logins" && segments.length === 2 && method === "DELETE")
      return agents.end(segments[1]!) ? new Response(null, { status: 204, headers: cors() }) : fail(404, "no-login", "No agent is signed in here with that id.");

    if (!parseDid(did)) return fail(400, "no-app", `Send ${APP_HEADER}: the DID of the app the shell runs.`);
    const makes = (head === "actors" && method === "POST") || (head === "bundles" && method === "PUT");
    const app = await moves.keptAs(did, makes);
    if (!app) return json({ error: "try-again", message: "This host couldn't check yet where this app moved from. Try again in a moment." }, 503, { "retry-after": "10" });

    if (head === "actors" && segments.length === 1 && method === "GET") return json({ actors: store.files(app).map(entry) });
    if (head === "actors" && segments.length === 2 && method === "POST") {
      const className = segments[1]!;
      if (!CLASS_RE.test(className)) return fail(400, "bad-class", "Not a class name.");
      const hash = request.headers.get("x-alto-client-hash");
      if (!hash) return fail(400, "client-version", "Send x-alto-client-hash: the hash of the build the shell runs.");
      const build = await keptBuild({ store, dataDir }, hash);
      const withdrawn = build?.did === app ? await moves.allow(build, true).then(() => undefined, (e: unknown) => e) : undefined;
      // The app's move was taken meanwhile: a file under the newer DID alone would be one nobody finds.
      if (store.keptDid(app) !== app) return api(request, did, by);
      if (!build || build.did !== app) return fail(409, "bundle-unknown", "Send this build of the app first.", { hash });
      if (!build.record.backend?.classes.includes(className)) return fail(404, "no-class", `This app's backend has no class ${className}.`);
      if (url.searchParams.has("home")) {
        const home = store.homeFile(app);
        if (home) return json(entry(home), 200);
      }
      // An Alto still on a DID the app moved from opens the files there are, and makes none.
      const moved = movedSince(build.record, store.didsOf(app));
      if (moved) return fail(409, "moved", `This app moved to ${moved}. Make the file from there.`, { to: moved });
      if (withdrawn instanceof Withdrawn) return fail(withdrawn.status, withdrawn.code, withdrawn.message);
      if (withdrawn) throw withdrawn;
      const at = now();
      const file: FileRow = {
        id: `${className}-${b64url(randomBytes(16))}`,
        did: app,
        className,
        build: build.hash,
        ran: null,
        ranMark: null,
        instance: null,
        failed: null,
        held: null,
        home: url.searchParams.has("home"),
        created: at,
        updated: at,
      };
      store.addFile(file, url.searchParams.get("name"));
      log(`created ${file.id} (${app})`);
      return json(entry(file), 201);
    }
    if (head === "bundles" && segments.length === 2 && method === "PUT") {
      const hash = segments[1]!;
      if (!BUNDLE_HASH.test(hash))
        return fail(400, "bad-hash", "A bundle's hash is its build hash (64 hex digits).");
      const bytes = await readBytes(request, MAX_BUNDLE_BYTES);
      if (!bytes) return fail(413, "too-big", `A bundle is at most ${MAX_BUNDLE_BYTES / 1024 / 1024} MB.`);
      const refused = ended();
      if (refused) return refused;
      try {
        await moves.accept(app, bytes);
        const build = await keepBundle({ store, dataDir, now: now(), document: moves.document }, app, hash, bytes);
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
      const refused = ended();
      if (refused) return refused;
      let body: unknown;
      try {
        body = JSON.parse(new TextDecoder().decode(text));
      } catch {
        body = undefined;
      }
      // As the cloud reads them: what an older shell left in a message (an address's query or path) goes here.
      const kept = readErrorReports(body);
      if (!kept) return fail(400, "bad-reports", "Send { reports: [{ code, message, route?, count }] }, at most 20.");
      store.addReports(app, now(), kept);
      for (const r of kept) appLog.line(`page error in ${app}`, `${r.code}: ${r.message}${r.count > 1 ? ` (x${r.count})` : ""}`);
      return json({ kept: kept.length }, 202);
    }
    if (head === "actor" && segments.length >= 2) return actor(request, app, segments.slice(1), by);
    return fail(404, "not-found", "Not a route of this host.");
  }

  /**
   * A call by the program altod runs in, which has checked who it is from: an alto-host/v1 request, answered as a
   * shell's is, or one for a kept build (bundle). In process only: no route leads here, and nothing in the request says who it is from.
   */
  const asOwner = async (request: Request, caller: UnstableCaller = {}): Promise<Response> => {
    if (!program) throw new Error("unstable_asOwner needs unstable_owner.");
    const { app = "", origin: from, agent, cap, screen, host = false } = caller;
    // What isn't exactly one of these is refused: read loosely, a null agent would be the owner, and the word "false" the host.
    if (cap !== undefined && cap !== "viewer") throw new Error('cap is "viewer" or left out.');
    if (screen !== undefined && !(screen && [screen.type, screen.action, screen.hash, screen.file].every((v) => typeof v === "string"))) throw new Error("A screen has its type, action, hash and file.");
    if (typeof host !== "boolean") throw new Error("host is true, false or left out.");
    if (agent !== undefined && (typeof agent !== "string" || !AGENT_NAME.test(agent))) throw new Error("An agent's name has up to 32 lowercase letters, digits and dashes, starting with a letter.");
    if (host && agent !== undefined) throw new Error("A call is the program's own or an agent's, not both.");
    if (screen && (host || agent !== undefined)) throw new Error("A screen's call is a page's.");
    if (from !== undefined && !(URL.canParse(from) && new URL(from).origin === from)) throw new Error(`Not a web origin: ${from}`);
    const own = new Request(atOrigin(request, origin));
    const path = new URL(own.url).pathname;
    if (path.startsWith(BUNDLES) && (own.method === "GET" || own.method === "HEAD")) return bundle(own);
    if (!path.startsWith(`${HOST_API}/`) || ((agent ?? cap ?? screen) !== undefined && !path.startsWith(`${HOST_API}/actor/`))) return fail(404, "not-found", "Not a route of this host.");
    own.headers.delete("origin");
    if (from !== undefined) {
      own.headers.set("origin", from);
      if (app) seenOrigin(app, from);
    }
    return api(own, app, { ended: () => undefined, inProcess: true, agent, cap, screen, host });
  };

  const takeFile = async ({ app: did, id, build: hash, home = false, created, updated }: TakenFile): Promise<void> => {
    if (!program) throw new Error("unstable_takeFile needs unstable_owner.");
    const className = parseHostLiveWorkerId(id)?.name;
    if (!className) throw new Error("A file's id is <Class>-<key>.");
    if (typeof home !== "boolean" || ![created, updated].every((at) => Number.isSafeInteger(at) && at >= 0)) throw new Error("home is true or false, and created and updated are milliseconds since 1970.");
    await alone.run(id, async () => {
      const build = BUNDLE_HASH.test(hash) ? await runnableBuild({ store, dataDir }, hash) : undefined;
      const app = store.keptDid(did);
      if (build?.did !== app) throw new Error("That build of the app isn't kept here: send it first (PUT /bundles/<hash>).");
      if (!build.record.backend?.classes.includes(className)) throw new Error(`That build has no class ${className}.`);
      if (store.file(id) || store.pendingFileDeletions().includes(id)) throw new Error(`${id} is here already, or is being deleted.`);
      if (home && store.homeFile(app)) throw new Error("The app has a home file here already.");
      const file: FileRow = { id, did: app, className, build: hash, ran: hash, ranMark: null, instance: null, failed: null, held: null, home, created, updated };
      checkColdData(openOptions, file);
      store.addFile(file);
      const failed = await reread(id);
      if (failed) {
        await stopFile(id);
        store.dropFile(id);
        throw new Error(failed.why);
      }
      log(`took over ${id} (${app})`);
    });
  };

  /** The program's calls to unstable_runBuild that haven't ended: altod's end waits for them. */
  const puttingBack = new Set<Promise<unknown>>();
  const runBuild = (file: HostedFile & { build: string }): Promise<{ build: string; unchecked?: string }> => {
    const work = putOnBuild(file).finally(() => puttingBack.delete(work));
    puttingBack.add(work);
    return work;
  };
  async function putOnBuild({ app: did, id, build: hash }: HostedFile & { build: string }): Promise<{ build: string; unchecked?: string }> {
    if (!program) throw new Error("unstable_runBuild needs unstable_owner.");
    const app = store.keptDid(did);
    const noFile = () => new Error("There's no such file of the app here.");
    if (!parseHostLiveWorkerId(id) || store.file(id)?.did !== app) throw noFile();
    const build = BUNDLE_HASH.test(hash) ? await keptBuild({ store, dataDir }, hash) : undefined;
    if (build?.did !== app) throw new Error("That build of the app isn't kept here: send it first (PUT /bundles/<hash>).");
    // Before the file is taken for it, as calls to it wait then.
    const { build: allowed, unread } = await moves.allow(build);
    await alone.run(id, async () => {
      // Looked at here, as a move may have been taken meanwhile.
      const moved = movedSince(build.record, store.didsOf(app));
      if (moved) throw new Error(`That build is signed as a DID the app moved from, and ${moved} is its own now.`);
      await updates.finish(id);
      if (store.file(id)?.did !== app) throw noFile();
      const failed = await reread(id);
      if (failed) throw new Error(failed.why);
      const file = store.file(id);
      if (!file) throw noFile();
      if (!build.record.backend?.classes.includes(file.className)) throw new Error(`That build has no class ${file.className}.`);
      await updates.runBuild(id, allowed, unread);
    });
    return { build: hash, ...(unread ? { unchecked: unread } : {}) };
  }

  const leaveFile = async ({ app, id }: HostedFile): Promise<void> => {
    if (!program) throw new Error("unstable_leaveFile needs unstable_owner.");
    await alone.run(id, async () => {
      if (store.file(id)?.did !== store.keptDid(app)) return;
      await updates.finish(id);
      await stopFile(id);
      store.dropFile(id);
      log(`gave up ${id} (${app}); its folders stay`);
    });
  };

  const http = new Hono();
  // The program's own doors are the only ones: altod's would take a password nobody has.
  if (program) http.all("*", () => fail(404, "not-found", "Not a route of this host."));
  http.get("/", async (c) => statusPage(store, origin, (await sessions.current(c.req.raw)) !== undefined));
  http.get(DISCOVERY_PATH, () => signIn.discovery());
  http.options(DISCOVERY_PATH, (c) => preflight(c.req.raw));
  http.get(AUTHORIZE_PATH, (c) => signIn.authorize(c.req.raw));
  http.post(AUTHORIZE_PATH, (c) => signIn.approve(c.req.raw));
  http.get("/login", (c) => signIn.login(c.req.raw));
  http.post("/login", (c) => signIn.loginAnswer(c.req.raw));
  http.post("/logout", (c) => signIn.logout(c.req.raw));
  // App tokens: the broker (/dbat/*) and the metadata that names it.
  for (const path of ["/.well-known/openid-configuration", "/.well-known/jwks.json", "/dbat/*"])
    http.all(path, async (c) => (await appTokens.route(c.req.raw)) ?? fail(404, "not-found", "Not a route of this host."));
  http.all(`${APP_API}/*`, (c) => (isStatewireDial(c.req.raw) ? dialed(c.req.raw) : door(c.req.raw)));
  // Agents: their sign-in, the page the owner approves one on, and their calls to files.
  http.all("/api/auth/*", (c) => agents.route(c.req.raw));
  http.get(DEVICE_PATH, (c) => agents.show(c.req.raw));
  http.post(DEVICE_PATH, (c) => agents.approve(c.req.raw));
  http.post("/api/cloud/cli/token", (c) => agents.token(c.req.raw));
  http.all(`${AGENT_API}/*`, (c) => agentCall(c.req.raw));
  http.get(`${BUNDLES}:file`, (c) => bundle(c.req.raw));
  http.options(`${BUNDLES}:file`, (c) => preflight(c.req.raw, "GET, HEAD"));
  http.options(`${HOST_API}/*`, (c) => preflight(c.req.raw));
  http.post(`${HOST_API}/token`, (c) => signIn.token(c.req.raw));
  http.all(`${HOST_API}/*`, async (c) => {
    const auth = await signIn.verify(c.req.raw);
    if (auth instanceof Response) return auth;
    return shellCall(c.req.raw, auth);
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
    fetch: withPlainCookies(origin, (request) => http.fetch(atOrigin(request, origin))),
    unstable_asOwner: asOwner,
    unstable_takeFile: takeFile,
    unstable_leaveFile: leaveFile,
    unstable_runBuild: runBuild,
    /** Wakes files for their schedules and follows their apps' feeds from now on: call it once the host is serving. */
    start() {
      wakes.start();
      updates.start();
    },
    /** For the server in front: an answer that failed, unless its sign-in ended or its box did (callFile logs that). */
    log: {
      error(line: string, e: unknown) {
        if (e !== SIGN_IN_ENDED && !(e instanceof SandboxError)) log(line, e);
      },
    },
    async close() {
      const remaining = [appLog, store, hold];
      try {
        // Its boxes stop under the handlers that run now; those schedules are tried again at the next start.
        const ending = [updates.stop(), wakes.stop(), Promise.allSettled([...puttingBack])];
        const stopped = await Promise.allSettled([worker.close(), ...ending]);
        // A deletion still needs the store after removing both folders. Its callers get any error.
        while (deletions.size) await Promise.allSettled(deletions.values());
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
