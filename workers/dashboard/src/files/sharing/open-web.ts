// Open to the web: a file of an app whose
// manifest declares alto.openWeb can be reached from the open web, once the
// file's owner says so in Alto's own prompt ("Allow connections from the open
// web to <file>?"): git at its address plus .git, its webhook URL and the URLs
// it signs. Every public URL to a file needs this one grant. The app only asks
// (alto.requestOpenWeb()); the grant lives on the LiveWorker in the cloud,
// and App info and the Files app show it and close it. Closed by default.
import { authorLine } from "../../lib/publisher";
import type { InstalledApp } from "../../apps/records/model";
import { backendApp } from "../../runtime/backend/app";
import { shareCall } from "../../runtime/live-workers/sharing";
import { CloudError } from "../../platform/cloud/request";
import { appManifest } from "../../apps/bundles/manifest";
import { askOwner } from "../../lib/owner-prompts";
import { myHandle } from "../../account/identity/profile";

/** Since when a file is open, and its address plus .git (none while it has no address). */
interface OpenWebState {
  url?: string;
  since: number;
}

const pending = new Map<string, Promise<{ open: boolean; url?: string }>>();

/** Whether the app's manifest declares alto.openWeb (it may ask; declaring opens nothing). */
function declaresOpenWeb(app: Pick<InstalledApp, "bundle" | "manifest">): boolean {
  try {
    return appManifest(app).openWeb !== undefined;
  } catch {
    return false;
  }
}

/** Opens or closes one file (its LiveWorker) to the web: the shell's own call, which app frames never reach. */
export async function setOpenWeb(app: InstalledApp, liveWorker: string, open: boolean): Promise<OpenWebState | null> {
  return (await shareCall<{ openWeb: OpenWebState | null }>(backendApp(app), liveWorker, "_openweb", "POST", { open }, open ? undefined : "this file may still be open to the web")).openWeb;
}

/**
 * alto.requestOpenWeb() for the file a frame runs: open already, its address; closed, its owner is asked in Alto's
 * prompt first. Only the owner opens a file; one question per file at a time.
 */
export function requestOpenWeb(app: InstalledApp, liveWorker: string, fileName: string): Promise<{ open: boolean; url?: string }> {
  if (!declaresOpenWeb(app)) return Promise.reject(new CloudError("not-declared", `${app.name} doesn't declare alto.openWeb in its manifest.`));
  const key = `${app.bundleId} ${liveWorker}`;
  const inflight = pending.get(key);
  if (inflight) return inflight;
  const p = (async () => {
    // The url is the file's address, which starts with its owner's handle: claimed here if Home hasn't yet.
    await myHandle().catch(() => null);
    const info = await shareCall<{ isOwner: boolean; openWeb?: OpenWebState | null }>(backendApp(app), liveWorker, "_info");
    if (info.openWeb) return { open: true, ...(info.openWeb.url ? { url: info.openWeb.url } : {}) };
    if (!info.isOwner) throw new CloudError("forbidden", "Only the file's owner can open it to the web.");
    const allow = await askOwner({ did: app.bundleId, appName: app.name, icon: app.icon, appKey: app.key, publisher: authorLine(app), fileName });
    if (!allow) return { open: false };
    const state = await setOpenWeb(app, liveWorker, true);
    return state ? { open: true, ...(state.url ? { url: state.url } : {}) } : { open: false };
  })().finally(() => pending.delete(key));
  pending.set(key, p);
  return p;
}
