// Opening an app from a URL in the dashboard (decision 17; src/lib/remote.ts
// for the rules). Its manifest comes through its own sandbox origin
// (/__appos/remote-manifest); the app record has no bundle: the sandbox
// serves the URL's server through its proxy.
import { listApps, notifyAppsChanged, type InstalledApp } from "./apps";
import { req, store } from "./db";
import { createLiveFile, liveFilesOf, type LiveFile } from "./live-files";
import { normalizeAppUrl } from "./remote";
import { sandboxOrigin } from "./sandbox";
import { devUpdateOrigins } from "./swbn/updates";
import { labelForUrl } from "./swbn/identity";

/** Local test servers apps from a URL may come from (dev builds only). */
export const DEV_REMOTE_ORIGINS: readonly string[] = import.meta.env?.DEV
  ? devUpdateOrigins((import.meta.env.VITE_APPOS_DEV_REMOTE_ORIGINS as string | undefined) ?? "")
  : [];

/**
 * Opens the app at `raw`: its record (made or refreshed from its manifest)
 * and its most recent file, or a new one in Recent. Returns the live file.
 */
export async function openRemoteApp(raw: string): Promise<LiveFile> {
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
