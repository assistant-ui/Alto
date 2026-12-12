// Opening an app from a URL in the dashboard (decision 17; src/lib/remote.ts
// for the rules). Its manifest comes through its own sandbox origin
// (/__appos/remote-manifest); the app record has no bundle: the sandbox
// serves the URL's server through its proxy.
//
// A URL that ends in .swbn is a signed bundle on a static host instead
// (src/lib/swbn/range.ts): read by range requests, never downloaded whole,
// and trusted for its signature, not its host.
import { listApps, notifyAppsChanged, type InstalledApp } from "./apps";
import { req, store } from "./db";
import { createLiveFile, liveFilesOf, type LiveFile } from "./live-files";
import { normalizeAppUrl } from "./remote";
import { sandboxOrigin } from "./sandbox";
import { checkUpdateUrl, devUpdateOrigins } from "./swbn/updates";
import { labelForUrl } from "./swbn/identity";
import { readHosted, saveHosted } from "./hosted";

/** A URL whose path ends in .swbn: a signed bundle to read by ranges, not a server. */
export function isBundleUrl(raw: string): boolean {
  try {
    return /\.swbn$/i.test(new URL(raw.trim().includes("://") ? raw.trim() : `https://${raw.trim()}`).pathname);
  } catch {
    return false;
  }
}

/**
 * Opens the signed bundle at `raw` without downloading it (src/lib/hosted.ts): its head, primary document, manifest
 * and icon are read by range requests and checked against its signed file list. The sandbox checks it all again, as
 * for an install, before anything runs. It follows the URL: each launch reads what the URL serves now. Returns the
 * live file.
 */
export async function openBundleUrl(raw: string): Promise<LiveFile> {
  const url = checkUpdateUrl(raw.trim(), DEV_REMOTE_ORIGINS);
  if (typeof url === "string") throw new Error(`Can't open ${raw}: ${url}.`);
  const read = await readHosted(url.href);
  const existing = (await listApps()).find((a) => a.bundleId === read.did);
  if (existing && !existing.bundleUrl) throw new Error(`${existing.name} is installed already, from its bundle. Remove it to open it from ${url.host} instead.`);
  const app = await saveHosted(read, { kind: "url", value: url.href }, { followsUrl: true });
  return (await liveFilesOf(app.id))[0] ?? (await createLiveFile(app, { from: "link" }));
}

/**
 * Local servers apps from a URL may come from in the dev server, besides public https hosts
 * (VITE_APPOS_DEV_REMOTE_ORIGINS). A production build has none.
 */
export const DEV_REMOTE_ORIGINS: readonly string[] =
  import.meta.env?.DEV ? devUpdateOrigins((import.meta.env.VITE_APPOS_DEV_REMOTE_ORIGINS as string | undefined) ?? "") : [];

/**
 * Opens the app at `raw`: its record (made or refreshed from its manifest)
 * and its most recent file, or a new one in Recent. Returns the live file.
 */
export async function openRemoteApp(raw: string): Promise<LiveFile> {
  if (isBundleUrl(raw)) return openBundleUrl(raw);
  const base = normalizeAppUrl(raw, DEV_REMOTE_ORIGINS);
  if (typeof base !== "string") throw new Error(base.error);
  const label = await labelForUrl(base);
  const res = await fetch(`${sandboxOrigin(label)}/__appos/remote-manifest?base=${encodeURIComponent(base)}`).catch(() => undefined);
  if (!res) throw new Error("appOS's sandbox did not answer.");
  const info = (await res.json().catch(() => ({ error: `The sandbox answered ${res.status}.` }))) as {
    name?: string;
    start?: string;
    icon?: string;
    error?: string;
  };
  if (!res.ok || !info.name || !info.start) throw new Error(info.error ?? `Could not read ${base}.`);
  const existing = (await listApps()).find((a) => a.bundleId === base);
  const prev = existing ? ((await req((await store("readonly")).get(existing.id))) as InstalledApp | undefined) : undefined;
  const app: InstalledApp = {
    ...(prev ?? {
      id: crypto.randomUUID(),
      addedAt: Date.now(),
      bundle: new ArrayBuffer(0),
      size: 0,
    }),
    key: label,
    bundleId: base,
    name: info.name,
    icon: info.icon?.startsWith("data:image/") ? info.icon : undefined,
    source: { kind: "url", value: base },
    hash: `remote:${base}`,
    remote: { url: base, start: info.start },
  };
  await req((await store("readwrite")).put(app));
  notifyAppsChanged();
  return (await liveFilesOf(app.id))[0] ?? (await createLiveFile(app, { from: "link" }));
}
