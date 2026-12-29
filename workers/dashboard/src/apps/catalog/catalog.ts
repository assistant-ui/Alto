// The App Store's catalog: apps published for Alto, as a static file the
// dashboard serves (public/apps/catalog.json). The store's page adds from
// it (src/pages/explore.tsx). Adding one adds it to your apps, served by
// the store's host (storeApp, src/apps/install/install-hosted.ts): nothing is downloaded, and
// it is signed, verified against its DID, and follows its manifest's update
// feed like any app. Its sandbox keeps what it checked, so it opens offline
// from then on.
//
// Who sees it (workers/dashboard/store.ts): with open sign-up, everyone signed in who is in Alto's Discord; while Alto is
// for members only, accounts staff and a verified email, @assistant-ui.com or one the worker's STORE_EXTRA_MEMBERS lists
// (organization membership doesn't count). The hosted dashboard's worker answers the catalog with 401 signed out and 403
// to anyone else, and Home shows the App Store only while the catalog loads (useStoreAccess).

import { useEffect, useState } from "react";
import { copyOf } from "../../../app-moves";
import type { BROWSE_ENTRY } from "../../lib/public-apps";
import { getApp, listApps } from "../records/store";
import type { AppSummary } from "../records/model";
import type { Opened } from "../install/opened";
import { accountNow, loadAccount, useAccount } from "../../account/session";
import { deviceStore } from "../../platform/storage/device-store";
import { openApp } from "../../files/opening/open-app";
import { addedByPerson } from "../../lib/first-open";
import { installBuild, installHosted } from "../install/install-hosted";
import { appIcon, type HomeApp } from "../../shell/home/home-records";
import { alreadyOffered, offered } from "../install/offered";
import { getSalt } from "../../lib/origins";
import { personHere } from "../../lib/person-here";
import { prioritizeApp } from "../../lib/pwa";
import { OPENING_MS, hostSilent } from "../../lib/read-hosted";
import { DEV_ORIGINS } from "../updates/dev-origins";
import { untilRemoved } from "../../lib/remove-app";
import { parseDid } from "../../../../../packages/app-bundle/src/swbn/identity";
import type { McpTool } from "../../../../../packages/app-bundle/src/swbn/mcp-listing";
import { BUNDLES_ORIGIN, bundleUrl } from "../../lib/bundle-url";
import { parseUpdateManifest, pickUpdate, type UpdateEntry } from "../../../../../packages/app-bundle/src/swbn/updates";
import { STORE_NAME } from "../../name";
import { startStoreBoot } from "../../lib/store-boot";
import { isStartId } from "../../shell/tabs/tab-ids";
import { looksUp } from "../../platform/telemetry/timing-watch";
import { storeChecked } from "../updates/updates";
import { cloudWord } from "../../runtime/live-workers/hosts";
import { appBytes } from "../bundles/bytes";
import { hostedListing } from "../bundles/contents";
import { servedFrom } from "../bundles/hosted";

const CATALOG_URL = "/apps/catalog.json";
const UNPUBLISHED_URL = "/apps/unpublished.json";

export interface CatalogApp {
  /** The app's DID: what an installed copy's bundleId must equal. */
  id: string;
  name: string;
  /** One line. */
  description: string;
  /** The shelf it is on in the explore page: a key of CATEGORIES (explore/categories.ts). */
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

export async function addRoleApp(entry: typeof BROWSE_ENTRY): Promise<AppSummary> {
  return (await getApp((await storeApp(catalogEntry(entry)!)).id))!;
}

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
 * The apps in the repository that the store doesn't list yet (scripts/apps/app-icons.ts unpublished), as the catalog has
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
  if (res.status === 401) throw new Error(`Sign in to ${cloudWord()} with your assistant-ui account to see ${STORE_NAME}.`);
  if (res.status === 403) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? "This account can't add apps.");
  if (!res.ok) throw new Error(`Couldn't load the apps (${res.status}).`);
  return parseCatalog(await res.json(), abs);
}

/** How long a feed is waited for. Without one the app comes from the address the catalog has for it (storeApp). */
const FEED_MS = 8_000;
/**
 * The build the app's address has now, where it stays for good: the store sends its apps' addresses on to the build's
 * own (bundle-url.ts). Undefined for an address that is the build itself. Throws when the store doesn't answer.
 */
async function buildAt(address: string, until: AbortSignal): Promise<{ src: string; hash: string } | undefined> {
  const res = await fetch(address, { method: "HEAD", cache: "no-store", signal: until }).catch((e: unknown) => {
    throw until.aborted ? hostSilent(e) : e;
  });
  if (!res.ok) throw new Error(`Couldn't load the app (${res.status}).`);
  const hash = res.url.split("/").at(-1)!;
  return res.url.startsWith(`${BUNDLES_ORIGIN}/`) ? { src: res.url, hash } : undefined;
}

/** The newest build the app's feed lists: a file that never changes (a build's own .wbn, or the cloud's by hash). None when it doesn't answer. */
export async function newestBuild(c: CatalogApp): Promise<StoreCheck | undefined> {
  if (!c.feed) return undefined;
  try {
    const res = await fetch(c.feed, { cache: "no-cache", credentials: "same-origin", signal: AbortSignal.timeout(FEED_MS) });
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
  const { listing } = await hostedListing({ bundle: new ArrayBuffer(0), bundleUrl: build?.entry.src ?? c.bundle, bundleHash: build?.entry.hash });
  return listing?.tools ?? null;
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
 * The App Store's Open: the app, served by the store's host (src/apps/install/install-hosted.ts), so nothing is downloaded. It is the
 * newest build the app's feed lists, which then updates it like any app; with no feed, the catalog's bundle, followed
 * as it changes. A members-only app's feed lists its builds at their public address by hash (workers/dashboard/store-uploads.ts
 * uploadsFeed), so it opens the same way. Downloaded and installed whole only when the build is on a host that
 * doesn't serve apps (servedFrom). `opened`: only opened, not added (brought.ts).
 */
export async function storeApp(c: CatalogApp, opened?: Opened): Promise<AppSummary> {
  if (c.away) {
    const listed = (await storeOpen()) && listing(await loadCatalog().catch(() => []), c.away);
    if (listed) return storeApp(listed, opened);
    // From a URL, it opens from there.
    if (c.away.url) {
      const { openRemoteApp } = await import("../../lib/remote-apps");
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
  // One end for all of it, however many of its steps are silent.
  const until = AbortSignal.timeout(OPENING_MS);
  const hint = c.latest;
  if (hint && Date.now() >= hint.checked && Date.now() - hint.checked < 60_000) {
    const { src, hash } = hint.entry;
    // A pruned or stale hint falls back to the feed. No record is written before checking the expected hash.
    const hosted = await installHosted(src, { kind: "url", value: src }, c.id, { expectedHash: hash, allowed, opened, until }).catch((e: unknown) => {
      if (until.aborted) throw e;
      return null;
    });
    if (hosted) {
      await storeChecked(hosted.id, hint.entry, hint.checked);
      return hosted;
    }
  }
  // Asked beside the feed, for the install that follows (install-hosted.ts installFrom).
  const moved = import("../../lib/did-moves").then((m) => m.movedApp(c.id));
  moved.catch(() => {});
  const build = await newestBuild(c);
  // A feed that doesn't answer now is still the app's: it follows its address only where it has none. Else the record has
  // the build that was read, and the next check of the feed moves it on.
  const entry = build?.entry ?? (c.feed && servedFrom(c.bundle) ? await buildAt(c.bundle, until) : undefined);
  const src = entry?.src ?? c.bundle;
  const app = await installBuild(entry ?? { src }, { did: c.id, followsUrl: !c.feed, allowed, opened, until, moved });
  if (build && servedFrom(src)) await storeChecked(app.id, build.entry, build.checked);
  return app;
}

/**
 * A store app's newest build, whole, for a copy of it (Developer's fork into App drafts, dev-apps.ts forkToDraft): the
 * build its feed lists, checked as appBytes checks one (signed as this app, and the build the feed names), with the
 * release it is. Nothing is added to the person's apps.
 */
export async function storeBuild(c: CatalogApp): Promise<{ bytes: ArrayBuffer; version?: string; build?: number }> {
  const entry = (await newestBuild(c))?.entry;
  const bytes = await appBytes({ bundleId: c.id, bundleUrl: entry?.src ?? c.bundle, bundleHash: entry?.hash, bundle: new ArrayBuffer(0) });
  return { bytes, version: entry?.version, build: entry?.build };
}

/**
 * Home's open of a store app that isn't here yet (the App Store, Home's Browse): added (storeApp), then opened as
 * Home opens any app (openApp). Answers the tab to go to, or undefined as openApp does. Its sandbox starts on the click, ahead of the install
 * (store-boot.ts), and the shell's own offline downloads wait for it (prioritizeApp).
 */
export async function openStoreApp(c: CatalogApp): Promise<string | undefined> {
  const found = looksUp();
  // Its sandbox is on the origin of its copy here: none starts while that copy is still being erased (the install waits
  // for that too, install-bundle.ts appToInstallOver).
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
    return found(id);
  } catch (e) {
    resume();
    cancelBoot();
    throw e;
  }
}

let access: { key: string; open: Promise<boolean> } | undefined;
/** Who the store was open for when last asked: until it is asked again it counts as open for them, so its icon is on Home from the start. */
const openFor = deviceStore<string | undefined>("alto:store-open", (kept) => (typeof kept === "string" ? kept : undefined));

/** Whether this person may see the App Store: the catalog loads. Checked once per sign-in state. */
function storeAccess(key: string): Promise<boolean> {
  if (access?.key !== key) {
    // Only the session Home started can use its access check. A session refresh drops both (account/session.ts).
    const initial = window.altoHome?.store;
    delete window.altoHome;
    access = { key, open: initial ?? answers(CATALOG_URL) };
    void access.open.then((open) => openFor.change(() => (open ? key : undefined)));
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
export function useStoreAccess(): boolean {
  const asked = useAccess(storeAccess);
  const person = personHere();
  const was = openFor.use();
  return asked ?? (!!person && navigator.onLine && was === `in:${person}`);
}
/** The same, once it is known. */
export async function storeAsked(): Promise<boolean> {
  const account = await loadAccount();
  return account.status === "signed-in" && storeAccess(`in:${account.user.id}`);
}

/** Whether this person may see the apps the store doesn't list yet (loadUnpublished), asked as useStoreAccess asks. */
export const useUnpublishedAccess = (): boolean => useAccess(unpublishedAccess) ?? false;

/** Undefined until it is known, false signed out. */
function useAccess(ask: (key: string) => Promise<boolean>): boolean | undefined {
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
  if (!key) return account.status === "signed-out" ? false : undefined;
  return open?.key === key ? open.open : undefined;
}
