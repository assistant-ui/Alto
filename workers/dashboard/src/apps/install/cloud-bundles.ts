import { bundleHash } from "../../../../../packages/app-bundle/src/swbn/verify";
import { uploadParts } from "../../../../../packages/app-bundle/src/swbn/parts";
import { startWork } from "../../shell/tabs/work";
import { HttpRangeSource } from "../../../../../packages/app-bundle/src/swbn/range";
import { BUNDLE_MAX_BYTES } from "../../../../../packages/app-bundle/src/swbn/updates";
import { bundleUrl } from "../../../../../packages/protocol/src/bundle-url";
import { CloudError, cloudJson, cloudAnswer } from "../../platform/cloud/request";
import { deviceStore } from "../../platform/storage/device-store";

/** The builds the cloud was seen to hold, kept on this device so that no open asks again: the last ones. It says when it has lost one (forgetUploaded). */
const seenThere = deviceStore<string[]>("alto:cloud-builds", (kept) => (Array.isArray(kept) ? kept.filter((k) => typeof k === "string") : []));
const MOST_SEEN = 50;
// Keyed by app and hash, as the cloud keeps bundles: two apps can share one hash.
const uploaded = {
  has: (key: string) => seenThere.read().includes(key),
  add: (key: string) => seenThere.change((all) => (all.includes(key) ? all : [...all, key].slice(-MOST_SEEN))),
  delete: (key: string) => seenThere.change((all) => all.filter((k) => k !== key)),
};

export function noteUploaded(did: string, hash: string): void {
  uploaded.add(`${did} ${hash}`);
}
/** What the cloud said to an upload of a build it won't take, by app and hash, and when: this page doesn't send it again for REFUSED_MS. */
const refusedUploads = new Map<string, { said: CloudError; at: number }>();
const REFUSED_MS = 5 * 60_000;
// A redial while the bundle is still going up waits on that upload instead of sending it again.
const uploading = new Map<string, Promise<void>>();

/** A bundle the shell doesn't keep (an app its host serves): its hash, and its bytes when a host must be sent them. */
export interface LazyBundle {
  hash: string;
  load: () => Promise<ArrayBuffer>;
  /** Where its host serves it by range: one over 32 MB goes to the cloud from there in parts, never loaded whole. */
  url?: string;
}

/**
 * Sends the bundle at `url` to the cloud in parts if it is over 32 MB, read by range a part
 * at a time; the cloud checks it whole against its signature. False for a smaller one, or a host that doesn't say the
 * size by range: that one goes whole.
 */
async function uploadBig(base: string, url: string, hash: string): Promise<boolean> {
  const probe = await fetch(url, { headers: { range: "bytes=0-0" }, credentials: "omit" }).catch(() => undefined);
  // A server that ignores Range is already sending the whole bundle. We only need its headers here.
  void probe?.body?.cancel().catch(() => {});
  const size = Number(/\/(\d+)$/.exec((probe?.status === 206 && probe.headers.get("content-range")) || "")?.[1]);
  if (!(size > BUNDLE_MAX_BYTES)) return false;
  const source = new HttpRangeSource(url);
  const out = await uploadParts<{ hash: string }>(
    (method, query, body) => cloudJson(`${base}/parts?${query}`, { method, body: body as BodyInit }),
    (start, end) => source.read(start, end),
    size,
  ).finally(() => source.stop());
  if (out.hash !== hash) throw new CloudError("bad-hash", "The bundle does not match its hash.");
  return true;
}

/** Forgets that the cloud holds this bundle: it answered bundle-unknown, so the next ensureUploaded asks it again. */
export function forgetUploaded(did: string, hash: string): void {
  uploaded.delete(`${did} ${hash}`);
}

/** Builds being asked about, by app and hash. */
const asking = new Map<string, Promise<boolean>>();
/** Whether the cloud holds this build. It says so to anyone, so it can be asked before who is signed in is known. */
function cloudHolds(did: string, hash: string): Promise<boolean> {
  const key = `${did} ${hash}`;
  if (uploaded.has(key)) return Promise.resolve(true);
  let asked = asking.get(key);
  if (!asked) {
    asked = cloudJson(`/bundles/${encodeURIComponent(did)}/${hash}/info`)
      .then(
        () => (uploaded.add(key), true),
        (e: unknown) => (e instanceof CloudError && e.code === "not-found" ? false : Promise.reject(e)),
      )
      .finally(() => asking.delete(key));
    asking.set(key, asked);
  }
  return asked;
}

/** Makes sure the cloud holds this bundle (it verifies it); uploads only if unknown. A lazy bundle is fetched only then. */
export async function ensureUploaded(did: string, bundle: ArrayBuffer | LazyBundle): Promise<string> {
  const hash = bundle instanceof ArrayBuffer ? await bundleHash(bundle) : bundle.hash;
  const key = `${did} ${hash}`;
  if (uploaded.has(key)) return hash;
  const refused = refusedUploads.get(key);
  if (refused && Date.now() - refused.at < REFUSED_MS) throw refused.said;
  let pending = uploading.get(key);
  if (!pending) {
    const base = `/bundles/${encodeURIComponent(did)}`;
    // A page reload would cut it off.
    const endWork = startWork();
    pending = (async () => {
      if (await cloudHolds(did, hash)) return;
      try {
        if (bundle instanceof ArrayBuffer || !bundle.url || !(await uploadBig(base, bundle.url, hash))) {
          const body = bundle instanceof ArrayBuffer ? bundle : await bundle.load();
          await cloudJson(base, { method: "POST", body, headers: { "content-type": "application/octet-stream" } });
        }
      } catch (e) {
        if (e instanceof CloudError && e.final) refusedUploads.set(key, { said: e, at: Date.now() });
        // A build sent twice is there once, and whatever waits for it wasn't sent: with its answer lost, nothing may be done all the same.
        throw e instanceof CloudError && e.lost ? new CloudError(e.code, "The Alto cloud didn't answer. Try again.") : e;
      }
      uploaded.add(key);
    })().finally(() => {
      uploading.delete(key);
      endWork();
    });
    uploading.set(key, pending);
  }
  await pending;
  return hash;
}

/** A bundle the cloud stores, by hash; checked against the hash before it is used. */
export async function fetchCloudBundle(did: string, hash: string): Promise<ArrayBuffer> {
  const res = await fetch(bundleUrl(did, hash), { credentials: "omit" });
  if (!res.ok) throw new CloudError("not-found", "The Alto cloud has no build with that hash.");
  const bytes = await res.arrayBuffer();
  if ((await bundleHash(bytes)) !== hash) throw new CloudError("bad-hash", "The bundle does not match its hash.");
  return bytes;
}

export async function cloudBundleInfo(did: string, hash: string): Promise<{ version: string; build?: number } | undefined> {
  try {
    return await cloudJson<{ version: string; build?: number }>(`/bundles/${encodeURIComponent(did)}/${hash}/info`);
  } catch {
    return undefined;
  }
}

/**
 * The newest build of an app the cloud holds (anyone who ran it uploaded it), if any. None for a store-only app asked
 * about by someone who isn't a member: the answer has no hash (the Worker's storeOnlyLatest).
 */
export async function latestCloudBundle(did: string): Promise<{ version: string; build?: number; hash: string; did?: string } | undefined> {
  return latestCloudBundleOrThrow(did).catch(() => undefined);
}

/** latestCloudBundle, but a cloud that couldn't answer throws: undefined only when it holds no build of `did` (404). */
export async function latestCloudBundleOrThrow(did: string): Promise<{ version: string; build?: number; hash: string; did?: string } | undefined> {
  const res = await fetch(`/api/cloud/bundles/${encodeURIComponent(did)}/latest`, { credentials: "same-origin", cache: "no-store" });
  if (res.status === 404) return undefined;
  const latest = await cloudAnswer<{ version: string; build?: number; hash?: string; did?: string }>(res, false);
  return latest.hash ? { ...latest, hash: latest.hash } : undefined;
}
