// The App Store's catalog: apps published for appOS, as a static file the
// dashboard serves (public/apps/catalog.json). Opening one adds it to your
// apps, served by the store's host (storeApp, src/lib/hosted.ts): nothing is
// downloaded, and it is signed, verified against its DID, and follows its
// manifest's update feed like any app.
//
// Only accounts staff or a verified email, @assistant-ui.com or one the
// worker's STORE_EXTRA_MEMBERS lists (organization membership doesn't count),
// sees the store: the hosted dashboard's worker answers the catalog with 401
// signed out and 403 to anyone else (workers/dashboard/store.ts), and Home shows the
// store only while the catalog loads (useStoreAccess).

import { useEffect, useState } from "react";
import { fetchBundle, installBundle, type AppSummary } from "./apps";
import { useAccount } from "./cloud";
import { installHosted, servedFrom } from "./hosted";
import { getSalt } from "./origins";
import { DEV_REMOTE_ORIGINS } from "./remote-apps";
import { parseDid } from "./swbn/identity";
import { bundleUrl } from "./bundle-url";
import { parseSignedBundle } from "./swbn/integrity";
import { sha512Hex } from "./swbn/verify";
import { parseUpdateManifest, pickUpdate } from "./swbn/updates";
import { rememberStoreCheck, type StoreCheck } from "./updates";

export const CATALOG_URL = "/apps/catalog.json";

export interface CatalogApp {
  /** The app's DID: what an installed copy's bundleId must equal. */
  id: string;
  name: string;
  /** One line. */
  description: string;
  /** Absolute URL. */
  icon?: string;
  publisher: string;
  /** The stable update feed (updates.json), absolute. */
  feed?: string;
  /** A recent, immutable build in the members-only catalog. Always checked by hash and DID before installing. */
  latest?: StoreCheck;
  /** The newest signed bundle (.swbn), absolute. */
  bundle: string;
}

const MAX_APPS = 200;
const str = (v: unknown, max = 200): string | undefined =>
  typeof v === "string" && v.trim() && v.length <= max ? v.trim() : undefined;

function url(v: unknown, base: string): string | undefined {
  const s = str(v, 2000);
  if (!s) return undefined;
  try {
    const u = new URL(s, base);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `{ "apps": [...] }`, with URLs relative to `base` (the catalog's URL).
 * Entries without a valid DID, a name or a bundle, or with a DID listed
 * twice, are skipped; a file that isn't a catalog throws.
 */
export function parseCatalog(json: unknown, base: string): CatalogApp[] {
  const apps = (json as { apps?: unknown } | null)?.apps;
  if (!json || typeof json !== "object" || !Array.isArray(apps)) throw new Error('The catalog is not { "apps": [...] }.');
  const out: CatalogApp[] = [];
  const seen = new Set<string>();
  for (const raw of apps.slice(0, MAX_APPS) as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const e = raw as Record<string, unknown>;
    const id = str(e.id, 500);
    const name = str(e.name, 60);
    const bundle = url(e.bundle, base);
    if (!id || !name || !bundle || seen.has(id) || !parseDid(id)) continue;
    seen.add(id);
    const icon = url(e.icon, base);
    const feed = url(e.feed, base);
    const entry = feed && e.latest ? parseUpdateManifest({ versions: [e.latest] }, feed)[0] : undefined;
    out.push({
      id,
      name,
      description: str(e.description) ?? "",
      ...(icon ? { icon } : {}),
      publisher: str(e.publisher, 100) ?? id,
      ...(feed ? { feed } : {}),
      ...(feed && entry?.hash && entry.src === bundleUrl(id, entry.hash) ? { latest: { feed, entry, checked: Date.now() } } : {}),
      bundle,
    });
  }
  return out;
}

export async function loadCatalog(href = CATALOG_URL): Promise<CatalogApp[]> {
  const abs = new URL(href, location.href).href;
  const res = await fetch(abs, { cache: "no-cache", credentials: "same-origin" });
  if (res.status === 401) throw new Error("Sign in to appOS Cloud with your assistant-ui account to see the App Store.");
  if (res.status === 403) throw new Error("The App Store is for verified @assistant-ui.com emails and a few listed others.");
  if (!res.ok) throw new Error(`Could not load the App Store (${res.status}).`);
  return parseCatalog(await res.json(), abs);
}

/** The newest build the app's feed lists: a file that never changes (a build's own .swbn, or the cloud's by hash). */
async function newestBuild(c: CatalogApp): Promise<StoreCheck | undefined> {
  if (!c.feed) return undefined;
  try {
    const res = await fetch(c.feed, { cache: "no-cache", credentials: "same-origin" });
    if (!res.ok) return undefined;
    const entry = pickUpdate(parseUpdateManifest(await res.json(), c.feed, DEV_REMOTE_ORIGINS), undefined);
    if (entry) return { feed: c.feed, entry, checked: res.redirected ? 0 : Date.now() };
  } catch {
    return undefined;
  }
}

/**
 * The App Store's Open: the app, served by the store's host (src/lib/hosted.ts), so nothing is downloaded. It is the
 * newest build the app's feed lists, which then updates it like any app; with no feed, the catalog's bundle, followed
 * as it changes. A members-only app's feed lists its builds at their public address by hash (workers/dashboard/store-uploads.ts
 * uploadsFeed), so it opens the same way. Downloaded and installed whole only where the build has no signed file list.
 */
export async function storeApp(c: CatalogApp): Promise<AppSummary> {
  // A first install can recover its origin salt while the feed and bundle load. newPlacement awaits the same read.
  void getSalt().catch(() => {});
  const hint = c.latest;
  if (hint && Date.now() >= hint.checked && Date.now() - hint.checked < 60_000) {
    const { src, hash } = hint.entry;
    // A pruned or stale hint falls back to the feed. No record is written before checking the expected hash.
    const hosted = await installHosted(src, { kind: "url", value: src }, c.id, { expectedHash: hash }).catch(() => null);
    if (hosted) {
      rememberStoreCheck(hosted.id, hint);
      return hosted;
    }
  }
  const build = await newestBuild(c);
  const src = build?.entry.src ?? c.bundle;
  const hosted = servedFrom(src) ? await installHosted(src, { kind: "url", value: src }, c.id, { followsUrl: !build, expectedHash: build?.entry.hash }) : null;
  if (hosted && build) rememberStoreCheck(hosted.id, build);
  if (hosted) return hosted;
  const bytes = await fetchBundle(src);
  const signed = parseSignedBundle(new Uint8Array(bytes));
  if (signed.webBundleId !== c.id || (build?.entry.hash && build.entry.hash !== await sha512Hex(signed.bundle))) {
    throw new Error("The bundle does not match the Store listing.");
  }
  return installBundle(bytes, { kind: "url", value: src });
}

let access: { key: string; open: Promise<boolean> } | undefined;

/** Whether this person may open the App Store: the catalog loads. Checked once per sign-in state. */
export function storeAccess(key: string): Promise<boolean> {
  if (access?.key !== key) {
    const open = fetch(new URL(CATALOG_URL, location.href), { method: "HEAD", cache: "no-cache", credentials: "same-origin" }).then(
      (res) => res.ok,
      () => false,
    );
    access = { key, open };
  }
  return access.open;
}

/** Home's App Store icon: shown once the catalog loads, so signed out or outside the organization it stays hidden. */
export function useStoreAccess(): boolean {
  const account = useAccount();
  const key = account.status === "signed-in" ? `in:${account.user.id}` : account.status;
  const [open, setOpen] = useState<{ key: string; open: boolean } | null>(null);
  useEffect(() => {
    if (key === "loading") return;
    let stale = false;
    void storeAccess(key).then((ok) => !stale && setOpen({ key, open: ok }));
    return () => {
      stale = true;
    };
  }, [key]);
  return open?.key === key && open.open;
}
