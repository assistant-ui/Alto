import type { InstalledApp } from "../../apps/records/model";
import { unpressed } from "../../lib/first-open";
import { bundleHash } from "../../../../../packages/app-bundle/src/swbn/verify";
import { innerBundle } from "../../../../../packages/app-bundle/src/swbn/integrity";
import { readManifest } from "../../../../../packages/app-bundle/src/swbn/manifest";
import type { LazyBundle } from "../../apps/install/cloud-bundles";
import { isHosted, appBytes } from "../../apps/bundles/bytes";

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
  /** An app its host serves (src/apps/bundles/bytes.ts): its build's hash, and its bytes only when a host must be sent them. */
  hosted?: LazyBundle & { declares: boolean };
}

/** The app whose file a host is asked about: as it is here, or its DID alone where it isn't on this device (callByDid). */
export type FileApp = BackendApp | { did: string; bundle?: undefined };

/** The app's build as hosts name it. */
export const buildOf = (app: BackendApp): Promise<string> => (app.hosted ? Promise.resolve(app.hosted.hash) : bundleHash(app.bundle));
/** What the cloud is sent to hold this build: the bundle, or how to get it. */
export const uploadOf = (app: BackendApp) => app.hosted ?? app.bundle;

const declaredCache = new WeakMap<ArrayBuffer, boolean>();
/** Whether the app's manifest declares alto.actors. */
export const declares = (app: BackendApp) => app.hosted?.declares ?? declaresLiveWorkers(app.bundle);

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
