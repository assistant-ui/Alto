import { CloudError } from "../../platform/cloud/request";
import { onShellHost } from "../../../../../packages/protocol/src/file-host";
import { CLOUD, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { routeLiveWorker } from "../live-workers/hosts";
import { ROLE_CAP_HEADER, isPlatformHeader } from "../../../../../packages/protocol/src/cloud-headers";
import { SCREEN_HEADER, screenRoute, SCREEN_ONLY } from "../../../../../packages/protocol/src/screen-calls";
import { controlCall, shellOnlyCall } from "../../../../../packages/protocol/src/shell-calls";
import { buildOf } from "./app";
import { backendUrl, pathOf, jsonError, sendToCloud, cloudSide } from "./cloud";
import { allowBuildNetwork } from "./builds";
import { dropWarmedInfo, takeWarmedInfo } from "./warm-info";
import { dropLiveWorkersCache } from "../live-workers/cache";
import { shareCallOf, joinedByShell } from "../live-workers/sharing";
import { liveWorkerOf } from "./access";
import type { BackendFrame } from "./port";

const MAX_BODY = 1024 * 1024;
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
/** Headers a frame may not set: credentials, identity, hop-by-hop, fetch metadata. */
const DROPPED = /^(authorization|dpop|cookie|origin|referer|host|connection|content-length|transfer-encoding|upgrade|keep-alive|te|trailer|expect|sec-.*|proxy-.*)$/i;

/** What a copy of an app to try hears when it asks for a file. */
export const TRYING = "This is a copy to try, so it makes no files. Open the app to make one.";

export type FrameRequest = { op: "fetch"; id: number; method: string; path: string; headers: [string, string][]; body?: ArrayBuffer };

/** The answer to an app whose own file was made at its word (serveBackend's `begun`), as the cloud answers a create, and to one whose couldn't be. */
const madeAnswer = (id: string | undefined) => (id === undefined ? undefined : Response.json({ id, name: parseLiveWorkerId(id)?.name, role: "owner", host: CLOUD }, { status: 201 }));
const refusedAnswer = (e: unknown) => (e instanceof CloudError ? jsonError(e.code === "signed-out" ? 401 : 503, e.code, e.message) : jsonError(503, "try-again", "Alto couldn't make this file. It tries again."));

export async function frameRequest(m: FrameRequest, frame: BackendFrame, signal: AbortSignal) {
  const { current, cap, started, begun, onShareCall } = frame;
  const url = backendUrl(m.path);
  const path = url ? pathOf(url) : "";
  const method = typeof m.method === "string" ? m.method.toUpperCase() : "";
  const screen = frame.screen && await frame.screen;
  let res: Response;
  if (!url) res = jsonError(400, "bad-path", "Not a backend path.");
  // Another host takes a screen's call from its page alone, whose token says which screen it is: one through here couldn't.
  else if (screen && (path !== m.path || !screenRoute(screen.file, method, path) || !onShellHost(screen.file))) res = jsonError(403, "screen-call", SCREEN_ONLY);
  else if (!METHODS.has(method)) res = jsonError(405, "method", `${m.method} is not allowed.`);
  // A read-only frame (a file another app shows) makes no new file and joins no link either; what else it may, the host says.
  else if (cap && method !== "GET" && method !== "HEAD" && /^\/actors(?:[/?]|$)|^\/actor\/[^/?]+\/_join(?:[/?]|$)/.test(path)) res = jsonError(403, "read-only", "This file is shown inside another app, read-only.");
  else if (frame.tried && method === "POST" && /^\/actors(?:[/?]|$)/.test(path)) res = jsonError(403, "trying", TRYING);
  else if (method === "POST" && await joinedByShell(current, path, m.body, signal)) res = Response.json({ joined: true });
  else if (shellOnlyCall(path, method)) {
    const sharing = shareCallOf(path);
    if (sharing) {
      onShareCall?.(decodeURIComponent(sharing));
      res = jsonError(403, "shell-only", "Only Alto's Share sheet changes who a file is shared with. It opens for the person right after a click in the app.");
    } else res = jsonError(403, "shell-only", "Only Alto itself makes this call. An app can't delete, restore, fork, join or share a file, or change its web access, storage, agents or network.");
  } else if (m.body !== undefined && (!(m.body instanceof ArrayBuffer) || m.body.byteLength > MAX_BODY)) {
    res = jsonError(413, "too-big", "Request bodies are capped at 1 MB.");
  } else {
    const making = method === "POST" && /^\/actors\//.test(path);
    const made = making ? await begun?.(url.searchParams.get("name") ?? undefined).then(madeAnswer, refusedAnswer) : undefined;
    if ((making && !made) || (path.startsWith("/server/") && (await current()).network)) await started(making);
    signal.throwIfAborted();
    const app = await current();
    const headers = new Headers();
    for (const [k, v] of Array.isArray(m.headers) ? m.headers : []) {
      if (typeof k === "string" && typeof v === "string" && !DROPPED.test(k) && !isPlatformHeader(k)) headers.set(k, v);
    }
    // A data call: its build's hosts are the person's to allow, as for one that asks its build first.
    if (app.network && !controlCall(path, method)) await allowBuildNetwork(app, await buildOf(app));
    const body = method === "GET" || method === "HEAD" ? undefined : m.body;
    const targetActor = method !== "GET" && method !== "HEAD" ? liveWorkerOf(path) : undefined;
    if (targetActor) dropWarmedInfo(targetActor);
    // A warmed answer is the person's own role's: never a capped frame's.
    const warmed = method === "GET" && ![...headers.keys()].length && !cap ? await takeWarmedInfo(app, path) : undefined;
    if (cap) headers.set(ROLE_CAP_HEADER, cap);
    if (screen) headers.set(SCREEN_HEADER, JSON.stringify(screen));
    signal.throwIfAborted();
    res =
      made ??
      warmed ??
      (await routeLiveWorker(app, { method, path, headers, body, signal }, cloudSide(app))) ??
      (await sendToCloud(app, url, method, headers, body, signal));
    if (
      res.ok &&
      method !== "GET" &&
      method !== "HEAD" &&
      /^\/(?:actors(?:\/|$)|actor\/[^/?]+\/_(?:join|members)(?:[/?]|$))/.test(path)
    ) {
      dropLiveWorkersCache(app.did);
    }
  }
  return { path, res };
}
