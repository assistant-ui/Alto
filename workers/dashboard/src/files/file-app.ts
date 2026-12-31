import type { AppRef } from "../runtime/live-workers/hosts";
import { getApp } from "../apps/records/store";
import type { AppSummary } from "../apps/records/model";
import type { Opened } from "../apps/install/opened";
import { installBuild, installFrom } from "../apps/install/install-hosted";
import { alreadyOffered } from "../apps/install/offered";
import { parseUpdateManifest, pickUpdate } from "../../../../packages/app-bundle/src/swbn/updates";
import { type FileApp, backendApp } from "../runtime/backend/app";
import { askHost } from "../apps/bundles/bytes";
import { servedFrom } from "../apps/bundles/hosted";

/** A URL that names a signed bundle, not a feed: a .wbn, or a host's bundle by hash. */
const bundlePath = (url: string) => /(\.wbn|\/bundles\/[^/]+\/[0-9a-f]{64})$/i.test(new URL(url).pathname);

/**
 * Gets the app a host named for one of its files: the build the host keeps, its bundle, or the newest build its update
 * feed lists. Read by range where it is served, so nothing is downloaded; else installed whole.
 * `opened`: a link or a file someone shared brings it here, so it isn't one the person added.
 */
export async function installRef(ref: AppRef, opened: Opened | undefined): Promise<AppSummary> {
  // Only the app the host named: its file runs under that DID.
  if (ref.bundle && servedFrom(ref.bundle)) return installFrom(ref.bundle, { allowed: alreadyOffered(ref), did: ref.did, opened });
  const src = ref.src;
  if (bundlePath(src) && servedFrom(src)) return installFrom(src, { allowed: alreadyOffered(ref), did: ref.did, opened });
  const res = await askHost(src, { credentials: "omit" });
  if (!res.ok) throw new Error(`Couldn't get ${ref.name ?? "the app"} from ${src} (${res.status}).`);
  const bytes = await res.arrayBuffer();
  if ((res.headers.get("content-type") ?? "").includes("json")) {
    const newest = pickUpdate(parseUpdateManifest(JSON.parse(new TextDecoder().decode(bytes)), src), undefined);
    if (!newest) throw new Error(`${src} lists no build of ${ref.name ?? "the app"}.`);
    return installBuild(newest, { allowed: alreadyOffered(ref), did: ref.did, opened });
  }
  return installFrom(src, { allowed: alreadyOffered(ref), did: ref.did, opened, download: async () => bytes });
}

/** A file's app as its host is asked: as it is here, else by its DID. */
export async function fileApp(app: Pick<AppSummary, "id" | "bundleId">): Promise<FileApp> {
  const here = app.id ? await getApp(app.id) : undefined;
  return here ? backendApp(here) : { did: app.bundleId };
}
