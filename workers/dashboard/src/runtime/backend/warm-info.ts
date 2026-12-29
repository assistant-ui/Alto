import { appToken, loadAccount } from "../../account/session";
import { early } from "../../account/early";
import { parseLiveWorkerId } from "../../lib/live-workers/model";
import { liveWorkerHosts, routeLiveWorker } from "../live-workers/hosts";
import { type BackendApp, buildOf, declares } from "./app";
import { backendUrl, sendToCloud, cloudSide } from "./cloud";
import { uploadedBuild } from "./builds";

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

export function dropWarmedInfo(actor: string) {
  for (const [k, v] of warmedInfo) {
    if (v.actor === actor) {
      v.dropped = true;
      warmedInfo.delete(k);
    }
  }
}

async function warmInfoKey(app: BackendApp, path: string): Promise<string | undefined> {
  // Of whoever was here last while it isn't known yet: another person's key is another one, so they never get it.
  const soon = early();
  const acct = declares(app) && !soon ? await loadAccount() : undefined;
  const userKey = declares(app) && soon ? soon : acct?.status === "signed-in" ? acct.user.id : "";
  const hash = await buildOf(app).catch(() => undefined);
  if (!hash) return undefined;
  return `${userKey}\0${app.did}\0${app.version ?? "0"}\0${app.build ?? ""}\0${hash}\0${path}`;
}

export async function takeWarmedInfo(app: BackendApp, path: string): Promise<Response | undefined> {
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
  if (warmedInfo.get(key) === hit) warmedInfo.delete(key);
  if (hit.dropped || !buffered) return undefined;
  return new Response(buffered.body, { status: buffered.status, statusText: buffered.statusText, headers: buffered.headers });
}

/**
 * Pre-warms the signed-in person's app token, the build its own calls name (uploadedBuild), and open file's LiveWorker
 * `_info` read (waking its Durable Object) in parallel while the app's frame boots. For somebody who was here before, beside the
 * read of who is signed in (account/early.ts).
 */
export function warmBackend(app: BackendApp, actors: readonly string[] = []): void {
  const hasHosts = liveWorkerHosts().length > 0;
  if (!declares(app) && !hasHosts) return;
  void (early() ? Promise.resolve(true) : loadAccount().then((acct) => acct.status === "signed-in")).then(async (signedIn) => {
    if (declares(app) && signedIn) {
      void appToken(app.did).catch(() => {});
      void uploadedBuild(app).catch(() => {});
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
