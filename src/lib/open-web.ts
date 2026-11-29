// Open to the web (docs/backend.md, "Open to the web"): a file of an app whose
// manifest declares appos.openWeb can be reached from the open web, once the
// file's owner says so in appOS's own prompt ("Allow connections from the open
// web to <file>?"): git at its address plus .git, its webhook URL and the URLs
// it signs. Every public URL to a file needs this one grant. The app only asks
// (appos.requestOpenWeb()); the grant lives on the LiveWorker in the cloud,
// and App info and the Files app show it and close it. Closed by default.
import type { InstalledApp } from "./apps";
import { backendApp, shareCall } from "./backend";
import { CloudError, myHandle } from "./cloud";
import { innerBundle } from "./swbn/integrity";
import { readManifest } from "./swbn/manifest";

/** Since when a file is open, and its address plus .git (none while it has no address). */
export interface OpenWebState {
  url?: string;
  since: number;
}

export interface OpenWebPrompt {
  id: number;
  appName: string;
  icon?: string;
  appKey: string;
  fileName: string;
  answer: (allow: boolean) => void;
}

let queue: OpenWebPrompt[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const pending = new Map<string, Promise<{ open: boolean; url?: string }>>();

export const currentOpenWebPrompt = (): OpenWebPrompt | undefined => queue[0];

export function onOpenWebPrompts(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The prompt's answer; called by PermissionPrompts. Dismissed is a no. */
export function answerOpenWebPrompt(id: number, allow: boolean) {
  const p = queue.find((q) => q.id === id);
  if (!p) return;
  queue = queue.filter((q) => q.id !== id);
  p.answer(allow);
  listeners.forEach((fn) => fn());
}

/** Whether the app's manifest declares appos.openWeb (it may ask; declaring opens nothing). */
export function declaresOpenWeb(app: Pick<InstalledApp, "bundle">): boolean {
  try {
    return readManifest(innerBundle(new Uint8Array(app.bundle))).openWeb !== undefined;
  } catch {
    return false;
  }
}

/** Opens or closes one file (its LiveWorker) to the web: the shell's own call, which app frames never reach. */
export async function setOpenWeb(app: InstalledApp, liveWorker: string, open: boolean): Promise<OpenWebState | null> {
  return (await shareCall<{ openWeb: OpenWebState | null }>(backendApp(app), liveWorker, "_openweb", "POST", { open })).openWeb;
}

/**
 * appos.requestOpenWeb() for the file a frame runs: open already, its address; closed, its owner is asked in appOS's
 * prompt first. Only the owner opens a file; one question per file at a time.
 */
export function requestOpenWeb(app: InstalledApp, liveWorker: string, fileName: string): Promise<{ open: boolean; url?: string }> {
  if (!declaresOpenWeb(app)) return Promise.reject(new CloudError("not-declared", `${app.name} doesn't declare appos.openWeb in its manifest.`));
  const key = `${app.bundleId} ${liveWorker}`;
  const inflight = pending.get(key);
  if (inflight) return inflight;
  const p = (async () => {
    // The url is the file's address, which starts with its owner's handle: claimed here if Home hasn't yet.
    await myHandle().catch(() => null);
    const info = await shareCall<{ isOwner: boolean; openWeb?: OpenWebState | null }>(backendApp(app), liveWorker, "_info");
    if (info.openWeb) return { open: true, ...(info.openWeb.url ? { url: info.openWeb.url } : {}) };
    if (!info.isOwner) throw new CloudError("forbidden", "Only the file's owner can open it to the web.");
    const allow = await new Promise<boolean>((resolve) => {
      queue.push({ id: ++seq, appName: app.name, icon: app.icon, appKey: app.key, fileName, answer: resolve });
      listeners.forEach((fn) => fn());
    });
    if (!allow) return { open: false };
    const state = await setOpenWeb(app, liveWorker, true);
    return state ? { open: true, ...(state.url ? { url: state.url } : {}) } : { open: false };
  })().finally(() => pending.delete(key));
  pending.set(key, p);
  return p;
}
