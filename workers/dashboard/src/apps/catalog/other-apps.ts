// The store's apps and the repository's that aren't here, for Search and the Apps page, and for where an app in
// Library is from: read for whoever the server lets read each list, and kept while the shell runs.
import { copiesOf, copyOf, firstOf, firstPartyDids } from "../../../app-moves";
import { CATEGORIES, OTHER_CATEGORY } from "../../../explore/categories";
import { getApp, listApps } from "../records/store";
import { getHomeLayout, type SavedHome } from "../../shell/home/layout";
import { hideFromHome, showOnHome } from "../../shell/home/actions";
import { manifestFields, type AppSummary, type InstalledApp } from "../records/model";
import { awayEntry, loadCatalog, loadUnpublished, newestBuild, openStoreApp, storeApp, type CatalogApp } from "./catalog";
import { accountNow } from "../../account/session";
import { CloudError } from "../../platform/cloud/request";
import { addedByPerson } from "../../runtime/permissions/first-open";
import { readBuild } from "../bundles/hosted";
import { fromTable } from "alto-ui/from-table";
import { publisherLabel } from "./publisher";
import { parseDid, PublisherUnavailableError } from "../../../../../packages/app-bundle/src/swbn/identity";
import { BundleRangeError, outage } from "../../../../../packages/app-bundle/src/swbn/range";
import { hostedListing } from "../bundles/contents";

/** The store's category for it, in Explore's words: null for one not published yet that has none. */
const categoryOf = ({ category }: CatalogApp, from: From) => fromTable(CATEGORIES, category ?? "") ?? (from === "catalog" ? OTHER_CATEGORY : null);

/** Which list an app is in: the store's, else the repository's of what the store doesn't list yet. */
type From = "catalog" | "repo";
interface Listed {
  app: CatalogApp;
  from: From;
  /** With the image in the address: an app can't read Alto's own files. */
  icon?: string;
}
/** An app that isn't here. */
export interface OtherApp {
  /** What openOther opens it by, which adds it. */
  key: string;
  did: string;
  name: string;
  icon?: string;
  by: string;
  description?: string;
  version?: string;
  category?: string | null;
  from?: From;
  /** It has no build yet, so there is nothing to open or add. */
  soon?: true;
  /** It has a sandbox, as one here does: a copy to try before it is added (openedOther), and its code. */
  sandbox?: true;
  /** It is the person's, on their Home from another device of theirs. Only then is it on Home, or can be put there (`onHome`). */
  otherDevice?: true;
  onHome?: true;
}
/** What the key of one begins with, before its DID. */
export const OTHER = "other:";

/** How long a listing waits for the lists, how long the next ones are told they are still coming, and how old they get. */
const WAIT_MS = 400;
/** And at least, where it has something to show without them: they are asked about again at once while they come. */
const LEAST_MS = 100;
const COMING_MS = 8000;
const FRESH_MS = 10 * 60_000;
/** How long lists that couldn't be read, or that the person may not read, aren't asked for again. */
const FAILED_MS = 60_000;

/** `failed`: when they last couldn't be read. */
let lists: { who: string; asked: number; read?: Listed[]; failed?: number; reading: Promise<unknown> } | undefined;

async function iconOf(url: string | undefined): Promise<string | undefined> {
  const image = url && (await fetch(url).then((r) => (r.ok ? r.blob() : undefined)).catch(() => undefined));
  if (!image || !image.type.startsWith("image/")) return undefined;
  return new Promise((done) => {
    const read = new FileReader();
    read.onload = () => done(read.result as string);
    read.onerror = () => done(undefined);
    read.readAsDataURL(image);
  });
}
async function readLists(): Promise<Listed[] | undefined> {
  const [catalog, repo] = await Promise.all([loadCatalog().catch(() => undefined), loadUnpublished().catch(() => [])]);
  if (!catalog) return undefined;
  const all = [...catalog.map((app) => ({ app, from: "catalog" as const })), ...repo.map((app) => ({ app, from: "repo" as const }))];
  return Promise.all(all.map(async (one) => ({ ...one, icon: await iconOf(one.app.icon) })));
}

/** Both lists, for who is signed in now. `coming`: they are still being read. Neither for a person who may not read the store's. `rest`: what else the listing waits for, which then doesn't wait for them. */
export async function otherLists(rest?: Promise<unknown>): Promise<{ read?: Listed[]; coming?: true }> {
  const account = accountNow();
  if (account.status === "loading") return { coming: true };
  const who = account.status === "signed-in" ? account.user.id : undefined;
  if (who === undefined) return ((lists = undefined), {});
  if (lists?.who !== who || Date.now() - (lists.failed ?? lists.asked) > (lists.failed ? FAILED_MS : FRESH_MS)) {
    const now: NonNullable<typeof lists> = { who, asked: Date.now(), read: lists?.who === who ? lists.read : undefined, reading: Promise.resolve() };
    // What was read before stays.
    now.reading = readLists().catch(() => undefined).then((read) => void (read ? (now.read = read) : (now.failed = Date.now())));
    lists = now;
  }
  const now = lists;
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  if (!now.read && !now.failed) await Promise.race([now.reading, wait(WAIT_MS), ...(rest ? [Promise.allSettled([rest, wait(LEAST_MS)])] : [])]);
  return now.read ? { read: now.read } : !now.failed && Date.now() - now.asked < COMING_MS ? { coming: true } : {};
}

/** Every DID the app `did` is known by, its own first. */
const didsOf = (did: string) => [did, ...firstPartyDids(did)];

/** Where an app here is from, and its category: null where the store doesn't list it. Undefined while the lists can't be read. Goes through the lists once, for all the apps asked about. */
export function listedAs(read: Listed[] | undefined): (app: Pick<AppSummary, "bundleId">) => { from?: From; category: string | null } | undefined {
  if (!read) return () => undefined;
  // The first in the lists that is the app, under whichever of its DIDs.
  const by = new Map<string, Listed>();
  for (const one of read) for (const did of didsOf(one.app.id)) if (!by.has(did)) by.set(did, one);
  return ({ bundleId }) => {
    const one = by.get(bundleId);
    return { ...(one ? { from: one.from } : {}), category: one ? categoryOf(one.app, one.from) : null };
  };
}

/** The one of `home`'s that only the person's other devices have that is the app `did`. */
const awayOf = (home: SavedHome) => {
  const first = firstOf(home.away ?? [], ({ app }) => app.did);
  return (did: string) => first(didsOf(did));
};
/** Whether it is on Home: its icon there is one the person takes off and puts back as any other's. */
const elsewhere = (home: SavedHome, away: { key: string }) => ({ otherDevice: true as const, ...(home.hidden?.includes(away.key) ? {} : { onHome: true as const }) });

/** The ones that aren't among the person's `apps`: the lists', once they are read, and the ones on their Home from their other devices, at once. */
export function othersOf(read: Listed[] | undefined, apps: readonly AppSummary[], home: SavedHome): OtherApp[] {
  const here = copiesOf(apps);
  const awayAs = awayOf(home);
  const listed = listedOf(read ?? [], here).map((one) => {
    const away = awayAs(one.did);
    return away ? { ...one, ...elsewhere(home, away) } : one;
  });
  const inList = firstOf(listed, (one) => one.did);
  const more = (home.away ?? []).filter(({ app }) => !here(app.did) && !inList(didsOf(app.did)));
  return [
    ...listed,
    ...more.map(({ key, app }): OtherApp => ({
      key: OTHER + app.did,
      did: app.did,
      name: app.name,
      by: publisherLabel({ bundleId: app.did, ...(app.url ? { remote: { url: app.url } } : {}) }).text,
      ...(app.icon ? { icon: app.icon } : {}),
      ...(app.description ? { description: app.description } : {}),
      ...elsewhere(home, { key }),
    })),
  ];
}
const listedOf = (read: Listed[], here: (did: string) => AppSummary | undefined): OtherApp[] =>
  read
    .filter(({ app }) => !here(app.id))
    .map(({ app, from, icon }) => ({
      key: OTHER + app.id,
      did: app.id,
      name: app.name,
      // As it is named once it is added. Its ✓ takes a read of its build (checkOther).
      by: publisherLabel({ bundleId: app.id }).text,
      ...(icon ? { icon } : {}),
      ...(app.description ? { description: app.description } : {}),
      ...(app.latest ? { version: app.latest.entry.version } : {}),
      category: categoryOf(app, from),
      from,
      ...(from === "repo" && !app.latest ? { soon: true as const } : { sandbox: true as const }),
    }));

async function otherApp(key: string): Promise<CatalogApp> {
  const { read } = await otherLists();
  const one = parseDid(key.slice(OTHER.length)) && read?.find(({ app }) => OTHER + app.id === key);
  if (!one) {
    const away = awayOf(await getHomeLayout())(key.slice(OTHER.length));
    if (away) return awayEntry(away.app);
    throw new CloudError("no-app", "That app isn't listed any more.");
  }
  if (one.from === "repo" && !one.app.latest) throw new CloudError("no-app", `${one.app.name} has no build yet.`);
  return one.app;
}
/** Opens one as the store does, which adds it. Answers the tab to go to. */
export async function openOther(key: string): Promise<string> {
  const id = await openStoreApp(await otherApp(key));
  if (!id) throw new CloudError("cancelled", "Nothing was opened.");
  return id;
}
/** Adds one, and opens nothing. Answers its id here. */
export async function addOther(key: string): Promise<string> {
  const app = await otherApp(key);
  try {
    const { id } = await storeApp(app);
    await addedByPerson(id);
    return id;
  } catch {
    throw new CloudError("failed", `Not added: ${app.name}.`);
  }
}
/** Puts the icon of one from another device on Home, or takes it off. */
export async function otherOnHome(key: string, on: boolean): Promise<void> {
  const away = awayOf(await getHomeLayout())(key.slice(OTHER.length));
  if (!away) throw new CloudError("no-app", "That app isn't on your other devices any more.");
  await (on ? showOnHome : hideFromHome)([away.key]);
}
/** Its newest build here, to try before it is added: only opened, so it is in none of the person's lists until they add it. */
export async function openedOther(key: string): Promise<InstalledApp> {
  const app = await otherApp(key);
  // At its own address: its server keeps what is done in it (`sandboxed`), and opening it adds it.
  if (app.away?.url) throw new CloudError("unsupported", `${app.name} has no copy to try.`);
  const here = copyOf(await listApps(), app.id);
  const build = app.latest ?? (await newestBuild(app));
  const { id } = here && build?.entry.hash && here.bundleHash === build.entry.hash ? here : await storeApp(app, "try");
  return (await getApp(id))!;
}
/** Its newest build, to read from where it is served. */
export async function otherBuild(key: string): Promise<Pick<InstalledApp, "bundleId" | "bundle" | "bundleUrl" | "bundleHash">> {
  const app = await otherApp(key);
  const build = app.latest ?? (await newestBuild(app));
  return { bundleId: app.id, bundle: new ArrayBuffer(0), bundleUrl: build?.entry.src ?? app.bundle, bundleHash: build?.entry.hash };
}

/** What Library opens to have the publisher of one checked, before its key. `publisher` in alto.files.all() says this shell has it. */
export const PUBLISHER = "publisher:";
const checks = new Map<string, { at: number; checked: Promise<{ verified: boolean }> }>();
/** Whether a check couldn't be made: its host is out of reach or no longer has the build, or its publisher is out of reach. Any other error is a no. */
const notMade = (e: unknown) => outage(e) || e instanceof PublisherUnavailableError || (e instanceof BundleRangeError && e.code === "gone");
/**
 * Whether its newest build is signed by its publisher, checked as it would be to add it (readBuild): every signature, a
 * signer among the keys its DID lists now, and the build its feed names. Throws when its host or its publisher can't be reached. Nothing is added.
 */
export async function checkOther(key: string): Promise<{ verified: boolean }> {
  const { bundleId, bundleUrl, bundleHash } = await otherBuild(key);
  const of = `${bundleId} ${bundleHash ?? bundleUrl}`;
  const had = checks.get(of);
  if (had && Date.now() - had.at < FRESH_MS) return had.checked;
  const checked = readBuild({ src: bundleUrl!, hash: bundleHash }, bundleId).then(
    (read) => ({ verified: !!read && !!publisherLabel({ bundleId, verifiedId: read.did }).check }),
    (e: unknown) => {
      if (notMade(e)) throw e;
      return { verified: false };
    },
  );
  checks.set(of, { at: Date.now(), checked });
  checked.catch(() => checks.delete(of));
  return checked;
}

const readings = new Map<string, ReturnType<typeof hostedListing>>();
/** What its newest build says of it: its manifest, and its tools. Read once a build, as several of Library's columns ask. */
export async function otherSays(key: string): ReturnType<typeof hostedListing> {
  const build = await otherBuild(key);
  const at = build.bundleHash ?? build.bundleUrl!;
  const reading = readings.get(at) ?? hostedListing(build);
  readings.set(at, reading);
  reading.catch(() => readings.delete(at));
  return reading;
}

/**
 * The apps only the person's other devices have, as their newest builds have them, for a list of what a new file can be of.
 * Each is a record only its caller holds, under addOther's key: nothing is added. One whose build can't be read isn't among them.
 */
export async function appsElsewhere(): Promise<InstalledApp[]> {
  const [apps, home] = await Promise.all([listApps(), getHomeLayout()]);
  // One from a URL keeps its files on its own server.
  const here = copiesOf(apps);
  const theirs = (home.away ?? []).filter(({ app }) => !app.url && !here(app.did));
  const read = await Promise.all(
    theirs.map(async ({ app: { did, name, icon } }): Promise<InstalledApp | undefined> => {
      const key = OTHER + did;
      const { manifest } = await otherSays(key).catch(() => ({ manifest: undefined }));
      return manifest && { id: key, key: did, bundleId: did, name, icon, size: 0, addedAt: 0, bundle: new ArrayBuffer(0), manifest, ...manifestFields(manifest) };
    }),
  );
  return read.filter((a) => a !== undefined);
}
/** `app` on this device: one of appsElsewhere is added first, where it didn't come meanwhile. */
export async function hereNow(app: InstalledApp): Promise<InstalledApp> {
  if (!app.id.startsWith(OTHER)) return app;
  return (await getApp(copyOf(await listApps(), app.bundleId)?.id ?? (await addOther(app.id))))!;
}
