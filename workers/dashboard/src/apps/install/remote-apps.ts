// Opening an app from a URL in the dashboard (the protocol's "Apps from a URL"
// for the rules). Its manifest is read straight from its server
// (readRemoteManifest), which must send CORS; the app record has no bundle:
// its sandbox origin's service worker serves the URL's server.
//
// A URL that ends in .wbn is a signed bundle on a static host instead:
// streamed by one GET when cold, then read by
// range for the gaps, never kept whole, and trusted for its signature, not
// its host.
import { addApp, getApp, notifyAppsChanged } from "../records/store";
import type { InstalledApp } from "../records/model";
import { committed, store } from "../../platform/storage/db";
import { removalLock } from "../records/remove-app";
import { createLiveFile } from "../../files/livefile/create";
import { liveFilesOf, type LiveFile } from "../../files/livefile/records";
import { fetchOnAppServer, normalizeAppUrl, onAppServer } from "../../../../../packages/protocol/src/remote-app-url";
import { openingTags } from "../../../../../packages/app-bundle/src/swbn/boot-manifest";
import { checkUpdateUrl } from "../../../../../packages/app-bundle/src/swbn/updates";
import { labelForUrl, labelIn } from "../../../../../packages/app-bundle/src/swbn/identity";
import { saveHosted } from "./install-hosted";
import { MAX_ICON_BYTES, iconDataUrl } from "../../../../../packages/shell/src/bundle-meta";
import { cleanText } from "../../../../../packages/protocol/src/shown-name";
import { readCapped } from "../../../../../packages/app-bundle/src/swbn/did-fetch";
import { DEV_ORIGINS } from "../updates/dev-origins";
import { appToInstallOver } from "./install-bundle";
import { readHosted } from "../bundles/hosted";

/** A URL whose path ends in .wbn: a signed bundle to read by ranges, not a server. */
function isBundleUrl(raw: string): boolean {
  try {
    return /\.wbn$/i.test(new URL(raw.trim().includes("://") ? raw.trim() : `https://${raw.trim()}`).pathname);
  } catch {
    return false;
  }
}

/**
 * Opens the signed bundle at `raw` without downloading it: its head, primary document, manifest
 * and icon are streamed by one GET (by range for what it skips) and checked against its signed file list. The sandbox checks it all again, as
 * for an install, before anything runs. It follows the URL: each launch reads what the URL serves now. Returns the
 * live file.
 */
async function openBundleUrl(raw: string, cancelled?: AbortSignal): Promise<LiveFile> {
  const url = checkUpdateUrl(raw.trim(), DEV_ORIGINS);
  if (typeof url === "string") throw new Error(`Can't open ${raw}: ${url}.`);
  const read = await readHosted(url.href);
  cancelled?.throwIfAborted();
  const app = await saveHosted(read, { kind: "url", value: url.href }, { followsUrl: true });
  return (await liveFilesOf(app.id))[0] ?? (await createLiveFile(app, { from: "link" }));
}

/**
 * Opens the app at `raw`: its record (made or refreshed from its manifest)
 * and its most recent file, or a new one in Recent. Returns the live file. `cancelled` before it is read: nothing is added.
 */
export async function openRemoteApp(raw: string, cancelled?: AbortSignal): Promise<LiveFile> {
  if (isBundleUrl(raw)) return openBundleUrl(raw, cancelled);
  const base = normalizeAppUrl(raw, DEV_ORIGINS);
  if (typeof base !== "string") throw new Error(base.error);
  const label = await labelForUrl(base);
  const prev = await appToInstallOver(base);
  // It runs on its origin for this Alto (AUI-856), where bootTarget places one opened before the cut.
  const runsOn = await labelIn(base, location.origin);
  const info = await readRemoteManifest(base);
  cancelled?.throwIfAborted();
  const record = (kept: Partial<InstalledApp> & Pick<InstalledApp, "id" | "addedAt" | "bundle" | "size">): InstalledApp => ({
    ...kept,
    key: label,
    runsOn,
    bundleId: base,
    name: info.name,
    icon: info.icon,
    source: { kind: "url", value: base },
    hash: `remote:${base}`,
    remote: { url: base, start: info.start },
  });
  let app = record(prev ?? { id: crypto.randomUUID(), addedAt: Date.now(), install: crypto.randomUUID(), bundle: new ArrayBuffer(0), size: 0 });
  // Another open of this URL (another tab) may have added it since prev was read: addApp checks and writes in one
  // transaction, and a loser refreshes the app that won instead of adding a second one.
  const same = prev ? undefined : await addApp(app);
  if (prev || same) {
    if (same) app = record(same);
    await removalLock(app.id, async () => {
      // Removed since it was read: added afresh.
      if (!(await getApp(app.id))) app = { ...app, id: crypto.randomUUID(), addedAt: Date.now(), install: crypto.randomUUID() };
      await committed((await store("readwrite")).put(app));
    });
    notifyAppsChanged();
  }
  return (await liveFilesOf(app.id))[0] ?? (await createLiveFile(app, { from: "link" }));
}

/** The first `<link rel="manifest" href>` of an HTML page. */
function manifestHref(html: string): string | undefined {
  for (const { text: tag } of openingTags(html, "link")) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1] ?? "";
    const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
    if (href && rel.toLowerCase().split(/\s+/).includes("manifest")) return href.replace(/&amp;/g, "&");
  }
  return undefined;
}

interface ManifestIcon {
  src?: unknown;
  sizes?: unknown;
  purpose?: unknown;
}

/** The icon to show: "any" purpose, an SVG ("any" size) first, then the largest up to 512 px. */
function pickIcon(icons: unknown): string | undefined {
  if (!Array.isArray(icons)) return undefined;
  const score = (i: ManifestIcon) => {
    const sizes = typeof i.sizes === "string" ? i.sizes.split(/\s+/) : [];
    if (sizes.includes("any")) return 100_000;
    const px = Math.max(0, ...sizes.map((s) => Number(s.split("x")[0]) || 0));
    return px <= 512 ? px : 1000 - px;
  };
  const usable = (icons as ManifestIcon[]).filter(
    (i) => i && typeof i.src === "string" && (typeof i.purpose !== "string" || i.purpose.split(/\s+/).includes("any")),
  );
  return usable.sort((a, b) => score(b) - score(a))[0]?.src as string | undefined;
}

/**
 * The name, start path and icon (a data: URL) of the app at `base`, from its page's Web App Manifest, read straight
 * from its server (AUI-889: no proxy). Throws, saying why, when the page links no manifest or it has no name.
 */
async function readRemoteManifest(base: string): Promise<{ name: string; start: string; icon?: string }> {
  const page = await fetchOnAppServer(base, new URL(base), "text/html");
  if (!page.ok) throw new Error(`${base} answered ${page.status}.`);
  const href = manifestHref(await page.text());
  if (!href) throw new Error(`${base} links no web app manifest (<link rel="manifest">).`);
  const manifestUrl = new URL(href, page.url || base);
  if (!onAppServer(base, manifestUrl)) throw new Error("The manifest is not on the app's server.");
  const m = await fetchOnAppServer(base, manifestUrl, "application/manifest+json, application/json");
  const manifest = (await m.json().catch(() => undefined)) as Record<string, unknown> | undefined;
  if (!m.ok || !manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw new Error("The manifest is not JSON.");
  const name = cleanText(manifest.name, 80) ?? cleanText(manifest.short_name, 80);
  if (!name) throw new Error("The manifest has no name.");
  let start = new URL(base).pathname;
  try {
    const s = new URL(typeof manifest.start_url === "string" ? manifest.start_url : ".", m.url || manifestUrl);
    if (onAppServer(base, s)) start = s.pathname + s.search;
  } catch {
    /* the base path */
  }
  let icon: string | undefined;
  try {
    const src = pickIcon(manifest.icons);
    const iconUrl = src ? new URL(src, m.url || manifestUrl) : undefined;
    if (iconUrl && onAppServer(base, iconUrl)) {
      const got = await fetchOnAppServer(base, iconUrl, "image/*");
      const type = (got.headers.get("content-type") ?? "").split(";")[0].trim();
      const bytes = got.ok && /^image\/(png|jpeg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon)$/.test(type) ? await readCapped(got, MAX_ICON_BYTES) : undefined;
      if (bytes) icon = iconDataUrl(type, bytes);
    }
  } catch {
    /* no icon: a monogram */
  }
  return { name, start, ...(icon ? { icon } : {}) };
}
