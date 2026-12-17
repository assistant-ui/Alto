// The App Store's catalog: apps published for appOS, as a static file the
// dashboard serves (public/apps/catalog.json). Home lists it under its Store
// tab (src/pages/Dashboard.tsx). Opening one adds it to your apps, served by
// the store's host (storeApp, src/lib/hosted.ts): nothing is downloaded, and
// it is signed, verified against its DID, and follows its manifest's update
// feed like any app. Its sandbox keeps what it checked, so it opens offline
// from then on.
//
// Only accounts staff or a verified email, @assistant-ui.com or one the
// worker's STORE_EXTRA_MEMBERS lists (organization membership doesn't count),
// sees the store: the hosted dashboard's worker answers the catalog with 401
// signed out and 403 to anyone else (workers/dashboard/store.ts), and Home shows the
// App Store only while the catalog loads (useStoreAccess).

import { useEffect, useState } from "react";
import type { AppSummary } from "./apps";
import { useAccount } from "./cloud";
import { openApp } from "./files";
import { appBytes, installFrom, installHosted, loadingSeed, servedFrom } from "./hosted";
import { getSalt } from "./origins";
import { prioritizeApp } from "./pwa";
import { DEV_ORIGINS } from "./remote-apps";
import { parseDid } from "./swbn/identity";
import { bundleUrl } from "./bundle-url";
import { parseUpdateManifest, pickUpdate, type UpdateEntry } from "./swbn/updates";
import { startStoreBoot } from "./store-boot";
import { isStartId } from "./tab-ids";
import { storeChecked } from "./updates";

const CATALOG_URL = "/apps/catalog.json";

export interface CatalogApp {
  /** The app's DID: what an installed copy's bundleId must equal. */
  id: string;
  name: string;
  /** One line. */
  description: string;
  /** The shelf it is on in the explore page: "create", "voice", "accounts", "agents", "developer" or "system". */
  category?: string;
  /** What it needs before it works, to finish "Needs …": "sign-in", "GitHub connected". Not in the description. */
  needs?: string;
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

/** A feed read: the newest build it listed, and when (0: unknown, as after a redirect). */
interface StoreCheck {
  entry: UpdateEntry;
  checked: number;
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

/** One entry as the catalog has it (lib/public-apps.ts), read as loadCatalog reads the catalog's. */
export const catalogEntry = (raw: object): CatalogApp | undefined => parseCatalog({ apps: [raw] }, new URL(CATALOG_URL, location.href).href)[0];

/**
 * `{ "apps": [...] }`, with URLs relative to `base` (the catalog's URL).
 * Entries without a valid DID, a name or a bundle, or with a DID listed
 * twice, are skipped; a file that isn't a catalog throws.
 */
function parseCatalog(json: unknown, base: string): CatalogApp[] {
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
    const entry = feed && e.latest ? parseUpdateManifest({ versions: [e.latest] }, feed, DEV_ORIGINS)[0] : undefined;
    out.push({
      id,
      name,
      description: str(e.description) ?? "",
      ...(str(e.category, 40) ? { category: str(e.category, 40) } : {}),
      ...(str(e.needs) ? { needs: str(e.needs) } : {}),
      ...(icon ? { icon } : {}),
      publisher: str(e.publisher, 100) ?? id,
      ...(feed ? { feed } : {}),
      ...(feed && entry?.hash && entry.src === bundleUrl(id, entry.hash) ? { latest: { entry, checked: Date.now() } } : {}),
      bundle,
    });
  }
  return out;
}

/**
 * The apps in the repository that the store doesn't list yet (scripts/app-icons.ts unpublished), as the catalog has
 * its own: for members too. One with a build uploaded has it as `latest` and opens as a store app does; one without
 * has nothing to open.
 */
export async function loadUnpublished(): Promise<CatalogApp[]> {
  const apps = await loadCatalog("/apps/unpublished.json");
  return Promise.all(apps.map(async (c) => ({ ...c, latest: await newestBuild(c) })));
}

export async function loadCatalog(path = CATALOG_URL): Promise<CatalogApp[]> {
  const abs = new URL(path, location.href).href;
  const res = await fetch(abs, { cache: "no-cache" });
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
    const entry = pickUpdate(parseUpdateManifest(await res.json(), c.feed, DEV_ORIGINS), undefined);
    if (entry) return { entry, checked: res.redirected ? 0 : Date.now() };
  } catch {
    return undefined;
  }
}

/**
 * The App Store's Open: the app, served by the store's host (src/lib/hosted.ts), so nothing is downloaded. It is the
 * newest build the app's feed lists, which then updates it like any app; with no feed, the catalog's bundle, followed
 * as it changes. A members-only app's feed lists its builds at their public address by hash (workers/dashboard/store-uploads.ts
 * uploadsFeed), so it opens the same way. Downloaded and installed whole only when the build is on a host that
 * doesn't serve apps (servedFrom).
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
      await storeChecked(hosted.id, hint.entry, hint.checked);
      return hosted;
    }
  }
  const build = await newestBuild(c);
  const src = build?.entry.src ?? c.bundle;
  const app = await installFrom(src, { did: c.id, hash: build?.entry.hash, followsUrl: !build });
  if (build && servedFrom(src)) await storeChecked(app.id, build.entry, build.checked);
  return app;
}

/**
 * A store app's newest build, whole, for a copy of it (Developer's fork into Drafts, dev-apps.ts forkToDraft): the
 * build its feed lists, checked as appBytes checks one (signed as this app, and the build the feed names), with the
 * release it is. Nothing is added to the person's apps.
 */
export async function storeBuild(c: CatalogApp): Promise<{ bytes: ArrayBuffer; version?: string; build?: number }> {
  const entry = (await newestBuild(c))?.entry;
  const bytes = await appBytes({ bundleId: c.id, bundleUrl: entry?.src ?? c.bundle, bundleHash: entry?.hash, bundle: new ArrayBuffer(0) });
  return { bytes, version: entry?.version, build: entry?.build };
}

/**
 * Home's open of a store app that isn't here yet (the App Store, Home's dock's Files): added (storeApp), then opened as
 * Home opens any app (openApp). Answers the tab to go to. Its sandbox starts on the click, ahead of the install
 * (store-boot.ts), and the shell's own offline downloads wait for it (prioritizeApp).
 */
export async function openStoreApp(c: CatalogApp): Promise<string> {
  const resume = prioritizeApp(c.id);
  const cancelBoot = startStoreBoot(c.id);
  try {
    const app = await storeApp(c);
    const id = await openApp(app.id);
    // The picker may stay open. Give an immediate file open priority until it appears, or up to
    // one second after its startup bytes arrive, then let the worker finish caching offline files.
    if (isStartId(id)) {
      const loading = loadingSeed(app.bundleHash);
      if (loading) void loading.then(() => setTimeout(resume, 1000));
      else resume();
    }
    if (app.bundleId !== c.id) cancelBoot();
    return id;
  } catch (e) {
    resume();
    cancelBoot();
    throw e;
  }
}

let access: { key: string; open: Promise<boolean> } | undefined;

/** Whether this person may see the App Store: the catalog loads. Checked once per sign-in state. */
function storeAccess(key: string): Promise<boolean> {
  if (access?.key !== key) {
    // Only the session Home started can use its access check. A session refresh drops both (cloud.ts).
    const initial = window.apposHome?.store;
    delete window.apposHome;
    const open = initial ?? fetch(new URL(CATALOG_URL, location.href), { method: "HEAD", cache: "no-cache", credentials: "same-origin" }).then(
      (res) => res.ok,
      () => false,
    );
    access = { key, open };
  }
  return access.open;
}

/** The App Store: shown once the catalog loads, so signed out or outside the organization it stays hidden. */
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
