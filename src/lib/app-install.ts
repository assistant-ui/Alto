// appos.install(bundle): an app hands appOS a signed bundle it made or holds (Bakeoff's Play: an app an agent built), and
// appOS asks the person, in its own prompt, whether to install and open it. The bytes come from the frame, so no URL is
// needed: nothing in a file can be fetched by a browser (decision 18, docs/backend.md "No fetch path to a backend"), so
// an install link (?install=<url>) can't name a bundle a LiveWorker keeps.
//
// The installed app is any other app: its own sandbox origin from its DID, its manifest's appos.network for its
// backend. Only signed bundles, by a key their DID lists (checked as the sandbox checks it, before anything else): the
// identity is the publisher's, never one this device makes for it. Any other is refused before the installed apps are
// read, with the same answer whether its DID is installed or not. A bundle whose DID is installed already updates
// that app, as a drop does, which only its publisher's key can sign; unlike a drop, where
// the person chose the file, it must be newer than the installed release, and the prompt says it is an update. The very
// bundle installed (Play pressed again) only opens the app. One that isn't newer installs nothing: appOS tells the
// person, and the asking app hears "declined" once they close that, as after a no, so it can't learn from the answer
// or its timing whether an app is installed or on which release.
import { installBundle, listApps, sha256Hex, verifySigned, type AppSummary, type InstalledApp } from "./apps";
import { readBundleMeta } from "./bundle-meta";
import { CloudError } from "./cloud";
import { isSigned } from "./swbn/integrity";
import { type ManifestInfo } from "./swbn/manifest";
import { compareReleases, releaseLabel } from "./swbn/release";

/** The largest bundle an app may hand over: the cloud's own cap on a bundle. */
export const MAX_INSTALL_BYTES = 32 * 1024 * 1024;

export interface InstallPrompt {
  id: number;
  /** The app asking, as Home shows it. */
  appName: string;
  icon?: string;
  appKey: string;
  /** The app it would install: its name and DID, and whether its backend may reach the network. */
  name: string;
  did: string;
  network: "none" | "some";
  /**
   * When the DID is installed already: the installed app's name, its release and this bundle's. "update": this one is
   * newer; "open": the very bundle installed, which only opens it; "current": not newer, so there is nothing to install,
   * and closing the notice is a no.
   */
  installed?: { name: string; from: string; to: string; kind: "update" | "open" | "current" };
  answer: (install: boolean) => void;
}

let queue: InstallPrompt[] = [];
let seq = 0;
const listeners = new Set<() => void>();

export const currentInstallPrompt = (): InstallPrompt | undefined => queue[0];

export function onInstallPrompts(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The prompt's answer; called by PermissionPrompts. Dismissed is a no. */
export function answerInstallPrompt(id: number, install: boolean) {
  const p = queue.find((q) => q.id === id);
  if (!p) return;
  queue = queue.filter((q) => q.id !== id);
  p.answer(install);
  listeners.forEach((fn) => fn());
}

/**
 * What a bundle says it is, and what it would do to the app installed with its DID, read before anything is installed.
 * Throws CloudError for anything that isn't a bundle signed by a key its DID lists.
 */
export async function describeBundle(bytes: unknown): Promise<Omit<InstallPrompt, "id" | "appName" | "icon" | "appKey" | "answer">> {
  if (!(bytes instanceof ArrayBuffer)) throw new CloudError("bad-request", "install(bundle) takes the bundle's bytes (an ArrayBuffer).");
  if (bytes.byteLength > MAX_INSTALL_BYTES) throw new CloudError("too-big", "Bundles are at most 32 MB.");
  const input = new Uint8Array(bytes);
  if (!isSigned(input)) throw new CloudError("unsigned", "Only signed bundles (.swbn) can be installed this way.");
  let did: string, name: string, manifest: ManifestInfo;
  try {
    // What the prompt says of the bundle is checked here, as its sandbox checks it: signed by a key its DID lists, so
    // an installed app's update is "signed by its publisher" (PermissionPrompts.tsx).
    const verified = await verifySigned(input);
    did = verified.identity.id;
    manifest = verified.manifest;
    name = readBundleMeta(verified.inner).name?.trim().slice(0, 80) || "An app";
  } catch (e) {
    throw new CloudError("bad-bundle", `This bundle can't be installed: ${e instanceof Error ? e.message : String(e)}`);
  }
  const network = manifest.network === undefined || manifest.network === "none" ? "none" : "some";
  // Every bundle is checked and hashed before the installed apps are read: the asking frame sees the prompt open (its
  // window blurs) or hears a refusal, and work done only for an installed app (up to 32 MB, which it picks) would time
  // as one.
  const hash = await sha256Hex(bytes);
  const installed = (await listApps()).find((a) => a.bundleId === did);
  if (!installed) return { name, did, network };
  const kind = installed.hash === hash ? "open" : compareReleases(manifest, installed) > 0 ? "update" : "current";
  return { name, did, network, installed: { name: installed.name, from: releaseLabel(installed), to: releaseLabel(manifest), kind } };
}

/**
 * appos.install(bundle) from `asker`'s frame: appOS's prompt, then the install (or the update of the app installed with
 * that DID). Resolves with the app installed, or rejects with describeBundle's errors, or with "declined" once the
 * person says no or closes the notice that there is nothing newer to install: the same answer either way.
 */
export async function requestInstall(asker: Pick<InstalledApp, "name" | "icon" | "key">, bytes: unknown): Promise<AppSummary> {
  const what = await describeBundle(bytes);
  const install = await new Promise<boolean>((resolve) => {
    queue.push({ id: ++seq, appName: asker.name, icon: asker.icon, appKey: asker.key, ...what, answer: resolve });
    listeners.forEach((fn) => fn());
  });
  if (!install || what.installed?.kind === "current") throw new CloudError("declined", `${what.name} wasn't installed.`);
  const same = what.installed?.kind === "open" && (await listApps()).find((a) => a.bundleId === what.did);
  return same || installBundle(bytes as ArrayBuffer, { kind: "file", value: `${what.name}.swbn` });
}
