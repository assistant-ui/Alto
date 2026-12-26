// The App Store's catalog: apps published for Alto, as a static file the
// dashboard serves (public/apps/catalog.json). The store's page adds from
// it (src/pages/Explore.tsx). Adding one adds it to your apps, served by
// the store's host (storeApp, src/lib/hosted.ts): nothing is downloaded, and
// it is signed, verified against its DID, and follows its manifest's update
// feed like any app. Its sandbox keeps what it checked, so it opens offline
// from then on.
//
// Who sees it (workers/dashboard/store.ts): with open sign-up, everyone signed in who is in Alto's Discord; while Alto is
// for members only, accounts staff and a verified email, @assistant-ui.com or one the worker's STORE_EXTRA_MEMBERS lists
// (organization membership doesn't count). The hosted dashboard's worker answers the catalog with 401 signed out and 403
// to anyone else, and Home shows the App Store only while the catalog loads (useStoreAccess).

import { useEffect, useState } from "react";
import { copyOf } from "../../app-moves";
import { getApp, listApps, type AppSummary } from "./apps";
import { accountNow, useAccount } from "./cloud";
import { openApp } from "./files";
import { addedByPerson } from "./first-open";
import { appBytes, appFileText, installBuild, installHosted, servedFrom } from "./hosted";
import { appIcon, type HomeApp } from "./home-records";
import { alreadyOffered, offered } from "./offered";
import { getSalt } from "./origins";
import { prioritizeApp } from "./pwa";
import { DEV_ORIGINS } from "./remote-apps";
import { untilRemoved } from "./remove-app";
import { parseDid } from "./swbn/identity";
import { parseMcpListing, type McpTool } from "./swbn/mcp-listing";
import { bundleUrl } from "./bundle-url";
import { parseUpdateManifest, pickUpdate, type UpdateEntry } from "./swbn/updates";
import { STORE_NAME } from "../name";
import { startStoreBoot } from "./store-boot";
import { isStartId } from "./tab-ids";
import { storeChecked } from "./updates";

const CATALOG_URL = "/apps/catalog.json";
const UNPUBLISHED_URL = "/apps/unpublished.json";

export interface CatalogApp {
  /** The app's DID: what an installed copy's bundleId must equal. */
  id: string;
  name: string;
  /** One line. */
  description: string;
  /** The shelf it is on in the explore page: "start", "create", "voice", "accounts", "agents", "developer" or "system". */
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
  /** The newest signed bundle (.wbn), absolute. */
  bundle: string;
  /** No listing of the store's: an app on the person's Home that isn't on this device, as another device of theirs described it (awayEntry). */
  away?: HomeApp;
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
 * its own: for members alone, with open sign-up too (useUnpublishedAccess). One with a build uploaded has it as `latest` and opens as a store app does; one without
 * has nothing to open.
 */
export async function loadUnpublished(): Promise<CatalogApp[]> {
  const apps = await loadCatalog(UNPUBLISHED_URL);
  return Promise.all(apps.map(async (c) => ({ ...c, latest: await newestBuild(c) })));
}

export async function loadCatalog(path = CATALOG_URL): Promise<CatalogApp[]> {
  const abs = new URL(path, location.href).href;
  const res = await fetch(abs, { cache: "no-cache" });
  if (res.status === 401) throw new Error(`Sign in to Alto with your assistant-ui account to see ${STORE_NAME}.`);
  if (res.status === 403) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? "This account can't add apps.");
  if (!res.ok) throw new Error(`Couldn't load the apps (${res.status}).`);
  return parseCatalog(await res.json(), abs);
}

/** The newest build the app's feed lists: a file that never changes (a build's own .wbn, or the cloud's by hash). */
export async function newestBuild(c: CatalogApp): Promise<StoreCheck | undefined> {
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
 * The tools a store app's files serve agents, before it is added: the listing its newest build carries, at the path
 * its manifest's alto.mcpListing names (mcpListingPath, as the build and App info read it), read alone by range from
 * where the build is, and checked against the build's signed file list. Null when the build has none, or it can't be
 * read. Nothing is installed.
 */
export async function storeTools(c: CatalogApp): Promise<McpTool[] | null> {
  const build = c.latest ?? (await newestBuild(c));
  let path: string | undefined;
  const text = await appFileText({ bundle: new ArrayBuffer(0), bundleUrl: build?.entry.src ?? c.bundle, bundleHash: build?.entry.hash }, (m) => {
    path = m.mcpListing;
    return path && `/${path}`;
  });
  const listing = text === undefined || !path ? null : parseMcpListing(text, path);
  return listing && !("error" in listing) ? listing.tools : null;
}

/** The store's entry of an app on the person's Home, whichever of its DIDs each has. */
const listing = (catalog: readonly CatalogApp[], app: HomeApp) => catalog.find((c) => appIcon(c.id) === appIcon(app.did));
/** An app on the person's Home that isn't here, as its icon needs it and its first open adds it (storeApp). */
export const awayEntry = (app: HomeApp, catalog?: readonly CatalogApp[]): CatalogApp => ({
  id: app.did,
  name: app.name,
  icon: app.icon ?? listing(catalog ?? [], app)?.icon,
  description: app.description ?? "",
  publisher: "",
  feed: app.feed,
  bundle: app.bundle ?? "",
  away: app,
});

/**
 * The App Store's Open: the app, served by the store's host (src/lib/hosted.ts), so nothing is downloaded. It is the
 * newest build the app's feed lists, which then updates it like any app; with no feed, the catalog's bundle, followed
 * as it changes. A members-only app's feed lists its builds at their public address by hash (workers/dashboard/store-uploads.ts
 * uploadsFeed), so it opens the same way. Downloaded and installed whole only when the build is on a host that
 * doesn't serve apps (servedFrom).
 */
export async function storeApp(c: CatalogApp): Promise<AppSummary> {
  if (c.away) {
    const listed = (await storeOpen()) && listing(await loadCatalog().catch(() => []), c.away);
    if (listed) return storeApp(listed);
    // From a URL, it opens from there.
    if (c.away.url) {
      const { openRemoteApp } = await import("./remote-apps");
      return (await getApp((await openRemoteApp(c.away.url)).app))!;
    }
  }
  const allowed = c.away ? offered : alreadyOffered(c);
  // A first install can recover its origin salt while the feed and bundle load. newPlacement awaits the same read.
  void getSalt().catch(() => {});
  // On its other first-party DID here: that copy (app-moves.ts copyOf), once no removal of one is under way.
  await untilRemoved(c.id);
  const here = copyOf(await listApps(), c.id);
  if (here && here.bundleId !== c.id) return here;
  const hint = c.latest;
  if (hint && Date.now() >= hint.checked && Date.now() - hint.checked < 60_000) {
    const { src, hash } = hint.entry;
    // A pruned or stale hint falls back to the feed. No record is written before checking the expected hash.
    const hosted = await installHosted(src, { kind: "url", value: src }, c.id, { expectedHash: hash, allowed }).catch(() => null);
    if (hosted) {
      await storeChecked(hosted.id, hint.entry, hint.checked);
      return hosted;
    }
  }
  const build = await newestBuild(c);
  const src = build?.entry.src ?? c.bundle;
  const app = await installBuild(build?.entry ?? { src }, { did: c.id, followsUrl: !build, allowed });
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
 * Home opens any app (openApp). Answers the tab to go to, or undefined as openApp does. Its sandbox starts on the click, ahead of the install
 * (store-boot.ts), and the shell's own offline downloads wait for it (prioritizeApp).
 */
export async function openStoreApp(c: CatalogApp): Promise<string | undefined> {
  // Its sandbox is on the origin of its copy here: none starts while that copy is still being erased (the install waits
  // for that too, apps.ts appToInstallOver).
  await untilRemoved(c.id);
  const resume = prioritizeApp(c.id);
  const cancelBoot = startStoreBoot(c.id);
  try {
    const app = await storeApp(c);
    // Theirs from now on, also when a link had brought it here (first-open.ts).
    await addedByPerson(app.id);
    const id = await openApp(app.id);
    if (!id || isStartId(id)) resume();
    if (!id || app.bundleId !== c.id) cancelBoot();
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
    const initial = window.altoHome?.store;
    delete window.altoHome;
    access = { key, open: initial ?? answers(CATALOG_URL) };
  }
  return access.open;
}

const answers = (path: string): Promise<boolean> =>
  fetch(new URL(path, location.href), { method: "HEAD", cache: "no-cache", credentials: "same-origin" }).then(
    (res) => res.ok,
    () => false,
  );

let unpublished: typeof access;
function unpublishedAccess(key: string): Promise<boolean> {
  if (unpublished?.key !== key) unpublished = { key, open: answers(UNPUBLISHED_URL) };
  return unpublished.open;
}

/** Whether the App Store is there for who is signed in now, as useStoreAccess says: false while that is still being asked. */
export async function storeOpen(): Promise<boolean> {
  const account = accountNow();
  return account.status === "signed-in" && Promise.race([storeAccess(`in:${account.user.id}`), Promise.resolve(false)]);
}

/**
 * The App Store: for someone signed in, once the catalog loads, so signed out or outside the organization it stays
 * hidden. Signed out it isn't asked for: the hosted worker refuses it then, and pnpm dev, which serves the catalog to
 * anyone as a file, is the same as it.
 */
export const useStoreAccess = (): boolean => useAccess(storeAccess);

/** Whether this person may see the apps the store doesn't list yet (loadUnpublished), asked as useStoreAccess asks. */
export const useUnpublishedAccess = (): boolean => useAccess(unpublishedAccess);

function useAccess(ask: (key: string) => Promise<boolean>): boolean {
  const account = useAccount();
  const key = account.status === "signed-in" ? `in:${account.user.id}` : undefined;
  const [open, setOpen] = useState<{ key: string; open: boolean } | null>(null);
  useEffect(() => {
    if (!key) return;
    let stale = false;
    void ask(key).then((ok) => !stale && setOpen({ key, open: ok }));
    return () => {
      stale = true;
    };
  }, [key, ask]);
  return key !== undefined && open?.key === key && open.open;
}
