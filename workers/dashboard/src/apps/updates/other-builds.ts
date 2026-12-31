import { getApp } from "../records/store";
import { sandboxTrust, type InstalledApp } from "../records/model";
import { runningApps } from "../../runtime/sandbox/logs";
import { bundleUrl } from "../../../../../packages/protocol/src/bundle-url";
import { saveHosted } from "../install/install-hosted";
import { isSigned, parseSignedBundle } from "../../../../../packages/app-bundle/src/swbn/integrity";
import { readManifest } from "../../../../../packages/app-bundle/src/swbn/manifest";
import { compareReleases } from "../../../../../packages/app-bundle/src/swbn/release";
import { hostClient, loadHosts } from "../../runtime/live-workers/saved-hosts";
import { CLOUD, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { UpdateError } from "../../../../../packages/app-bundle/src/swbn/updates";
import { appHash, fetchBundle } from "../bundles/bytes";
import { readHosted, servedFrom } from "../bundles/hosted";
import { heldFor, releaseOf, takesUpdates, type CheckResult } from "./feed";
import { checkBundle, checkUpdate } from "./checks";
import { applyBundle } from "./apply";
import { after, recordFailure } from "./one-at-a-time";

/**
 * Installs the cloud's build `hash` of this app, as any update: read by range from the cloud's copy (nothing is
 * downloaded, and a bundle stored here goes; its data stays). Same checks, the app's trust, and App info's "Updated to" line.
 */
export function installCloudBuild(id: string, hash: string): Promise<CheckResult> {
  return after(id, async () => {
    const app = await getApp(id);
    if (!app) return { status: "skipped" };
    try {
      const url = bundleUrl(app.bundleId, hash);
      const read = await readHosted(url, app.bundleId, { trust: sandboxTrust(app) });
      const got = releaseOf(read.manifest);
      if (read.hash !== hash) throw new UpdateError(`The cloud's build isn't ${app.name} ${hash.slice(0, 8)}.`);
      checkUpdate({ did: read.did, hash: read.hash, release: got, network: read.manifest.network, signed: read.head.signed }, app, { from: "cloud", src: url });
      await saveHosted(read, app.source ?? { kind: "url", value: url }, { updating: app });
      return { status: "updated", version: got.version, build: got.build };
    } catch (error) {
      return recordFailure(id, error);
    }
  });
}

/** Host builds (`<app id> <url>`) installHostBuild read and found no newer than the app's: updateToFloor's none. */
export const hostNotNewer = new Set<string>();

/** How long an open waits for a host to name its build before it launches the one here. */
const HOST_BUILD_MS = 5000;
/** How long an open then waits for that build to arrive and install; past it, the one here launches. */
const HOST_INSTALL_MS = 15_000;

/**
 * An app with no update feed, opened on a host's file: the build that host names for its files now (GET /files
 * `app.bundle`, the newest it keeps), installed first when it is newer than this one, as any update (signed as this
 * app by a key its DID lists now, a higher build, read by range). A publisher's own copy on its own host (`alto host
 * push`) updates only this way: without it, a device keeps the build it first opened, and so does the host's file,
 * which moves only to the build a device opens it with. Only before a launch with no copy running; any failure
 * launches the build here.
 */
export async function appForHostFile(app: InstalledApp, actor: string): Promise<InstalledApp> {
  const ref = parseLiveWorkerId(actor);
  if (!ref || ref.host === CLOUD || takesUpdates(app) || runningApps().includes(app.id) || !navigator.onLine) return app;
  // A build an earlier open queued (past HOST_INSTALL_MS): this launch applies it (appForOpen), checked again, and
  // the host is asked again on the open after, not downloaded once more now.
  if (app.updates?.pending) return app;
  const saved = (await loadHosts()).hosts.find((h) => h.id === ref.host);
  if (!saved) return app;
  const named = await hostClient(saved).files(AbortSignal.timeout(HOST_BUILD_MS)).then(
    (files) => files.find((f) => f.id === actor)?.app,
    () => undefined,
  );
  const bundle = named?.did === app.bundleId ? named.bundle : undefined;
  // The build it runs already (a host names a bundle by its hash): nothing to read.
  const have = app.bundleHash || app.bundle?.byteLength ? await appHash(app).catch(() => undefined) : undefined;
  if (!bundle || (have && bundle.endsWith(`/${have}`))) return app;
  // Held for its new hosts: appForOpen asks next, not downloaded again.
  const held = heldFor(app);
  if (held?.from === "host" && held.src === bundle && !held.allowed) return app;
  // Past HOST_INSTALL_MS the build here launches, and an install that has not begun to swap queues its build for
  // the next open instead (Update ready), so a host that stalls its bundle never holds the file closed.
  let pastDeadline = false;
  let swapping = false;
  const install = installHostBuild(app.id, bundle, () => (swapping = !pastDeadline));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ended = new Promise<undefined>((done) => (timer = setTimeout(() => done(undefined), HOST_INSTALL_MS)));
  const result = await Promise.race([install, ended]);
  clearTimeout(timer);
  pastDeadline = !result;
  // Begun to swap: the stored build is changing, so this open waits for it (stage and swapIn are bounded).
  const done = result ?? (swapping ? await install : undefined);
  return done?.status === "updated" ? ((await getApp(app.id)) ?? app) : app;
}

/**
 * Installs the build of this app at a host's `url` when it is newer than the one here (appForHostFile): read by range
 * where it is served, else downloaded whole. `now` says, once the build is read and checked, whether it
 * swaps in now; if not, a whole build is queued for the next launch (as a feed's), and a range read is left for the
 * next open of the host's file.
 */
export function installHostBuild(id: string, url: string, now: () => boolean): Promise<CheckResult> {
  return after(id, async () => {
    const app = await getApp(id);
    // Queued while this waited (an earlier open's install, past its deadline): the next launch applies that one.
    if (!app || app.updates?.pending) return { status: "skipped" };
    try {
      if (servedFrom(url)) {
        const read = await readHosted(url, app.bundleId, { trust: sandboxTrust(app) });
        const got = releaseOf(read.manifest);
        if (read.did === app.bundleId && compareReleases(got, releaseOf(app)) <= 0) {
          hostNotNewer.add(`${id} ${url}`);
          return { status: "none" };
        }
        checkUpdate({ did: read.did, hash: read.hash, release: got, network: read.manifest.network, signed: read.head.signed }, app, { from: "host", src: url });
        if (!now()) return { status: "skipped" };
        await saveHosted(read, app.source ?? { kind: "url", value: url }, { updating: app });
        return { status: "updated", version: got.version, build: got.build };
      }
      const bytes = new Uint8Array(await fetchBundle(url, "omit"));
      if (isSigned(bytes) && compareReleases(releaseOf(readManifest(parseSignedBundle(bytes).bundle)), releaseOf(app)) <= 0) {
        hostNotNewer.add(`${id} ${url}`);
        return { status: "none" };
      }
      await checkBundle(bytes, app, { from: "host", src: url });
      return await applyBundle(app, bytes.buffer, now());
    } catch (error) {
      return recordFailure(id, error);
    }
  });
}
