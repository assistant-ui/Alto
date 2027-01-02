import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CATEGORIES, UNPUBLISHED_CATEGORIES } from "../../workers/dashboard/explore/categories.ts";
import { STORE_ONLY_DIRS } from "../../workers/dashboard/store.ts";
import { UNLISTED } from "../../workers/dashboard/unlisted-apps.ts";
import { FOR_EVERYONE } from "../../workers/dashboard/src/apps/catalog/public-apps.ts";
import OWN_APPS from "../../workers/dashboard/own-apps.json" with { type: "json" };
import { NEW_HOST, OLD_HOST, newApp, newDid, newFeedPath, oldDid } from "../../workers/dashboard/app-moves.ts";

export const APPS = join(import.meta.dirname, "../../apps");
const OLD_DID_PREFIX = oldDid("");
const appHost = (onNew: boolean) => (onNew ? NEW_HOST : OLD_HOST);
export const feedUrl = (feed: string, onNew: boolean) => `https://${appHost(onNew)}/apps/${feed}`;
const storeFiles = (dir: string, onNew: boolean) => ({
  publisher: appHost(onNew),
  feed: onNew ? newFeedPath(dir).slice("/apps/".length) : `${dir}/updates.json`,
  bundle: `${dir}/${dir}.wbn`,
});
/** Draw's public links predate the store, so it has a listing outside STORE_ONLY_DIRS. */
const PUBLIC_LISTED = new Set(["draw"]);

type Catalog = { apps: { id: string; name: string; category: string; feed: string; bundle: string; icon?: string }[] };
export const readCatalog = (publicDir: string): Catalog => JSON.parse(readFileSync(join(publicDir, "apps/catalog.json"), "utf8"));
export const didFolders = (publicDir: string) => readdirSync(join(publicDir, "apps")).filter((name) => existsSync(join(publicDir, "apps", name, "did.json")));

/**
 * Throws when public/apps/catalog.json disagrees with what it lists: an app in apps/ under another DID or feed than its
 * manifest's, an app this dashboard is the DID host of (on either host) without its DID document beside the catalog or at another feed,
 * an app of ours missing from own-apps.json (or one there that is gone), one with a DID document here and no icon.svg, neither
 * beside it nor in apps/<app>/public,
 * a guide (apps/examples/gallery/docs) named for an app the catalog doesn't list yet,
 * an app under a category Explore doesn't have, a listed app hosted elsewhere that isn't store-only (STORE_ONLY_DIRS), or a store-only folder the catalog doesn't list.
 */
export function checkCatalog(publicDir: string) {
  const catalog = readCatalog(publicDir);
  const wrong: string[] = [];
  const elsewhere = new Set<string>();
  const dirs = new Set<string>();
  for (const app of catalog.apps) {
    if (!Object.hasOwn(CATEGORIES, app.category)) wrong.push(`${app.name}'s category, ${app.category}, isn't one of CATEGORIES (workers/dashboard/explore/categories.ts).`);
    const dir = app.feed.split("/")[0]!;
    dirs.add(dir);
    const manifest = join(APPS, dir, "manifest.json");
    if (existsSync(manifest)) {
      const { alto: fields } = JSON.parse(readFileSync(manifest, "utf8")) as { alto?: { did?: string; update?: string } };
      if (fields?.did !== app.id) wrong.push(`${app.name} is listed as ${app.id}; apps/${dir}/manifest.json says ${fields?.did}.`);
      // The DID selects the host even when the listed feed is wrong.
      const feed = feedUrl(app.feed, !!newApp(app.id));
      if (fields?.update !== feed) wrong.push(`${app.name}'s feed is listed as ${feed}; apps/${dir}/manifest.json says ${fields?.update}.`);
    }
    // On alto-os.com: an app made there (pnpm app:new) has its own document here, and one moved there its old DID's,
    // from which newDocument makes the new one.
    const onNew = newApp(app.id);
    if (!onNew && !app.id.startsWith(OLD_DID_PREFIX)) {
      elsewhere.add(dir);
      continue;
    }
    const name = onNew ?? app.id.slice(OLD_DID_PREFIX.length);
    const { feed, bundle } = storeFiles(name, !!onNew);
    if (app.feed !== feed || app.bundle !== bundle) wrong.push(`${app.name} (${app.id}) is listed at ${app.feed} and ${app.bundle}, not ${feed} and ${bundle}.`);
    const did = join(publicDir, "apps", name, "did.json");
    const ids = onNew ? [app.id, oldDid(name)] : [app.id];
    if (!existsSync(did)) wrong.push(`${app.name} (${app.id}) has no DID document at public/apps/${name}/did.json.`);
    else if (!ids.includes((JSON.parse(readFileSync(did, "utf8")) as { id?: string }).id ?? "")) wrong.push(`public/apps/${name}/did.json isn't ${ids.join(" or ")}'s.`);
  }
  const storeOnly = [...elsewhere].filter((dir) => !PUBLIC_LISTED.has(dir));
  for (const dir of storeOnly) if (!STORE_ONLY_DIRS.has(dir)) wrong.push(`/apps/${dir}/ is listed only in the store: add it to STORE_ONLY_DIRS (workers/dashboard/store.ts).`);
  for (const dir of STORE_ONLY_DIRS) if (!dirs.has(dir)) wrong.push(`STORE_ONLY_DIRS (workers/dashboard/store.ts) names ${dir}, which the catalog doesn't list.`);
  // The entries in FOR_EVERYONE are the catalog's own, word for word.
  for (const own of FOR_EVERYONE) {
    const listed: Record<string, unknown> | undefined = catalog.apps.find((a) => a.id === own.id);
    if (!listed) {
      wrong.push(`${own.name} (${own.id}) has an entry in workers/dashboard/src/apps/catalog/public-apps.ts, and none in catalog.json.`);
      continue;
    }
    const copy: Record<string, unknown> = own;
    for (const key of new Set([...Object.keys(listed), ...Object.keys(copy)]))
      if (listed[key] !== copy[key])
        wrong.push(
          `${own.name}'s ${key} isn't the same in its two places. Both change in one commit:\n    workers/dashboard/public/apps/catalog.json: ${JSON.stringify(listed[key]) ?? "none"}\n    workers/dashboard/src/apps/catalog/public-apps.ts: ${JSON.stringify(copy[key]) ?? "none"}`,
        );
  }
  // Every app of ours, by its folder, as readPlace allows in timing logs.
  const folders = didFolders(publicDir);
  for (const name of folders) if (!OWN_APPS.includes(name)) wrong.push(`${name} isn't in workers/dashboard/own-apps.json: add it.`);
  for (const name of OWN_APPS) if (!folders.includes(name)) wrong.push(`workers/dashboard/own-apps.json names ${name}, which has no public/apps/${name}/did.json.`);
  for (const name of folders) if (![join(publicDir, "apps", name), join(APPS, name, "public")].some((dir) => existsSync(join(dir, "icon.svg")))) wrong.push(`${name} has a DID document and no icon.svg, in public/apps/${name} or apps/${name}/public.`);
  // A guide named for an app (stickies, sheets-budget) is read by everybody, so its app is one everybody can add.
  const hidden = new Set(unpublished(catalog).map((a) => a.dir));
  for (const file of readdirSync(join(APPS, "examples/gallery/docs"), { recursive: true }) as string[]) {
    const app = /(?:^|\/)(?:\d+-)?([a-z0-9]+)(?:-[a-z0-9-]+)?\.md$/.exec(file)?.[1];
    if (app && hidden.has(app)) wrong.push(`The guide apps/examples/gallery/docs/${file} is for ${app}, which the catalog doesn't list yet: everybody could read it, and only the team can add the app. Land the guide with the listing.`);
  }
  if (wrong.length) throw new Error(`The App Store catalog (${join(publicDir, "apps/catalog.json")}) disagrees with the apps:\n  ${wrong.join("\n  ")}`);
}

/**
 * The apps in apps/ that the catalog doesn't list yet, as catalog entries: each one this dashboard is the DID host of,
 * from its manifest, at the feed and bundle it has once a build is uploaded (OWN_APP).
 * Explore lists them for members at /apps/unpublished.json (isStorePath). An app leaves
 * when the catalog lists it. One the App Store doesn't show (UNLISTED), listed once or never, isn't among them.
 */
export function unpublished(catalog: Catalog) {
  const listed = new Set([...catalog.apps, ...UNLISTED].map((a) => a.id));
  return readdirSync(APPS).flatMap((dir) => {
    const manifest = join(APPS, dir, "manifest.json");
    if (!existsSync(manifest)) return [];
    const { name, description, alto: fields } = JSON.parse(readFileSync(manifest, "utf8")) as { name: string; description?: string; alto?: { did?: string } };
    const onNew = fields?.did === newDid(dir);
    if (!fields?.did || (!onNew && fields.did !== oldDid(dir)) || listed.has(fields.did)) return [];
    return [{ id: fields.did, dir, name, category: UNPUBLISHED_CATEGORIES[dir], description, icon: `${dir}/icon.svg`, ...storeFiles(dir, onNew) }];
  });
}
