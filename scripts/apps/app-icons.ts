// The App Store's icons at /apps/<app>/icon.svg, from each app's own (apps/<app>/public/icon.svg) rather than a second
// copy in the dashboard's public/apps/: for each app its catalog (public/apps/catalog.json) shows with that icon, or
// whose DID document is public/apps/<app>/did.json. Copied into production builds, and served by the dev server.
// Also checks, in dev and at build, that the catalog agrees with the apps and with the store's folder list (checkCatalog),
// and serves the apps the catalog doesn't list yet beside it, at /apps/unpublished.json (unpublished).
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Plugin } from "vite";
import { CATEGORIES, UNPUBLISHED_CATEGORIES } from "../../workers/dashboard/explore/categories.ts";
import { STORE_ONLY_DIRS } from "../../workers/dashboard/store.ts";
import { UNLISTED } from "../../workers/dashboard/unlisted-apps.ts";
import { FOR_EVERYONE } from "../../workers/dashboard/src/lib/public-apps.ts";
import OWN_APPS from "../../workers/dashboard/own-apps.json" with { type: "json" };
import { NEW_HOST, newApp, newDid, newFeedPath, oldDid } from "../../workers/dashboard/app-moves.ts";

const APPS = join(import.meta.dirname, "../../apps");
const OWN_DID = "did:web:appos.assistant-ui.workers.dev:apps:";
const FEEDS = "https://appos.assistant-ui.workers.dev/apps/";
/** Listed with its feed here but public, not store-only (workers/dashboard/store.ts): Draw's links predate the store. */
const PUBLIC_LISTED = new Set(["draw"]);

/**
 * Throws when public/apps/catalog.json disagrees with what it lists: an app in apps/ under another DID or feed than its
 * manifest's, an app this dashboard is the DID host of (on either host) without its DID document beside the catalog or at another feed,
 * an app of ours missing from own-apps.json (or one there that is gone),
 * an app under a category Explore doesn't have, a listed app hosted elsewhere that isn't store-only (workers/dashboard/store.ts STORE_ONLY_DIRS), or a store-only folder the catalog doesn't list.
 */
export function checkCatalog(publicDir: string) {
  const catalog = JSON.parse(readFileSync(join(publicDir, "apps/catalog.json"), "utf8")) as { apps: { id: string; name: string; category: string; feed: string; bundle: string }[] };
  const wrong: string[] = [];
  const elsewhere = new Set<string>();
  const dirs = new Set<string>();
  for (const app of catalog.apps) {
    if (!Object.hasOwn(CATEGORIES, app.category)) wrong.push(`${app.name}'s category, ${app.category}, isn't one of CATEGORIES (workers/dashboard/explore/categories.ts).`);
    if (/^[a-z]+:/i.test(app.feed)) continue;
    const dir = app.feed.split("/")[0]!;
    dirs.add(dir);
    const manifest = join(APPS, dir, "manifest.json");
    if (existsSync(manifest)) {
      const { alto: fields } = JSON.parse(readFileSync(manifest, "utf8")) as { alto?: { did?: string; update?: string } };
      if (fields?.did !== app.id) wrong.push(`${app.name} is listed as ${app.id}; apps/${dir}/manifest.json says ${fields?.did}.`);
      // An app made on alto-os.com (pnpm app:new) has its feed there (app-moves.ts newFeedPath).
      const feed = newApp(app.id) ? `https://${NEW_HOST}/apps/${app.feed}` : FEEDS + app.feed;
      if (fields?.update !== feed) wrong.push(`${app.name}'s feed is listed as ${feed}; apps/${dir}/manifest.json says ${fields?.update}.`);
    }
    // On alto-os.com: an app made there (pnpm app:new) has its own document here, and one moved there its old DID's,
    // from which workers/dashboard/app-moves.ts makes the new one.
    const onNew = newApp(app.id);
    if (!onNew && !app.id.startsWith(OWN_DID)) {
      elsewhere.add(dir);
      continue;
    }
    const name = onNew ?? app.id.slice(OWN_DID.length);
    const feed = onNew ? newFeedPath(name).slice("/apps/".length) : `${name}/updates.json`;
    if (app.feed !== feed || app.bundle !== `${name}/${name}.wbn`) wrong.push(`${app.name} (${app.id}) is listed at ${app.feed} and ${app.bundle}, not ${feed} and ${name}/${name}.wbn.`);
    const did = join(publicDir, "apps", name, "did.json");
    const ids = onNew ? [app.id, oldDid(name)] : [app.id];
    if (!existsSync(did)) wrong.push(`${app.name} (${app.id}) has no DID document at public/apps/${name}/did.json.`);
    else if (!ids.includes((JSON.parse(readFileSync(did, "utf8")) as { id?: string }).id ?? "")) wrong.push(`public/apps/${name}/did.json isn't ${ids.join(" or ")}'s.`);
  }
  const storeOnly = [...elsewhere].filter((dir) => !PUBLIC_LISTED.has(dir));
  for (const dir of storeOnly) if (!STORE_ONLY_DIRS.has(dir)) wrong.push(`/apps/${dir}/ is listed only in the store: add it to STORE_ONLY_DIRS (workers/dashboard/store.ts).`);
  for (const dir of STORE_ONLY_DIRS) if (!dirs.has(dir)) wrong.push(`STORE_ONLY_DIRS (workers/dashboard/store.ts) names ${dir}, which the catalog doesn't list.`);
  // The entries everyone gets are the catalog's own, word for word (workers/dashboard/src/lib/public-apps.ts).
  for (const own of FOR_EVERYONE) {
    const listed = (catalog.apps as unknown as Record<string, unknown>[]).find((a) => a.id === own.id);
    if (!listed) {
      wrong.push(`${own.name} (${own.id}) has an entry in workers/dashboard/src/lib/public-apps.ts, and none in catalog.json.`);
      continue;
    }
    const copy: Record<string, unknown> = own;
    for (const key of new Set([...Object.keys(listed), ...Object.keys(copy)]))
      if (listed[key] !== copy[key])
        wrong.push(
          `${own.name}'s ${key} isn't the same in its two places. Both change in one commit:\n    workers/dashboard/public/apps/catalog.json: ${JSON.stringify(listed[key]) ?? "none"}\n    workers/dashboard/src/lib/public-apps.ts: ${JSON.stringify(copy[key]) ?? "none"}`,
        );
  }
  // Every app of ours, by its folder: what the cloud may log of where a time was taken (workers/dashboard/src/platform/telemetry/timings.ts).
  const folders = readdirSync(join(publicDir, "apps")).filter((name) => existsSync(join(publicDir, "apps", name, "did.json")));
  for (const name of folders) if (!OWN_APPS.includes(name)) wrong.push(`${name} isn't in workers/dashboard/own-apps.json: add it.`);
  for (const name of OWN_APPS) if (!folders.includes(name)) wrong.push(`workers/dashboard/own-apps.json names ${name}, which has no public/apps/${name}/did.json.`);
  if (wrong.length) throw new Error(`The App Store catalog (${join(publicDir, "apps/catalog.json")}) disagrees with the apps:\n  ${wrong.join("\n  ")}`);
}

/**
 * The apps in apps/ that the catalog doesn't list yet, as catalog entries: each one this dashboard is the DID host of,
 * from its manifest, at the feed and bundle it has once a build is uploaded (workers/dashboard/store-uploads.ts OWN_APP).
 * Explore lists them for members (/apps/unpublished.json, a store path: workers/dashboard/store.ts). An app leaves
 * when the catalog lists it. One it listed once and no longer offers (unlisted-apps.ts) isn't among them.
 */
function unpublished(publicDir: string) {
  const catalog = JSON.parse(readFileSync(join(publicDir, "apps/catalog.json"), "utf8")) as { apps: { id: string }[] };
  const listed = new Set([...catalog.apps, ...UNLISTED].map((a) => a.id));
  return readdirSync(APPS).flatMap((dir) => {
    const manifest = join(APPS, dir, "manifest.json");
    if (!existsSync(manifest)) return [];
    const { name, description, alto: fields } = JSON.parse(readFileSync(manifest, "utf8")) as { name: string; description?: string; alto?: { did?: string } };
    const onNew = fields?.did === newDid(dir);
    if (!fields?.did || (!onNew && fields.did !== OWN_DID + dir) || listed.has(fields.did)) return [];
    const [publisher, feed] = onNew ? [NEW_HOST, newFeedPath(dir).slice("/apps/".length)] : ["appos.assistant-ui.workers.dev", `${dir}/updates.json`];
    return [{ id: fields.did, dir, name, category: UNPUBLISHED_CATEGORIES[dir], description, icon: `${dir}/icon.svg`, publisher, feed, bundle: `${dir}/${dir}.wbn` }];
  });
}
const UNPUBLISHED = "/apps/unpublished.json";

/** Each icon's path on the site ("/apps/riff/icon.svg") and the file it is. */
export function appIcons(publicDir: string): Map<string, string> {
  const catalog = JSON.parse(readFileSync(join(publicDir, "apps/catalog.json"), "utf8")) as { apps: { icon?: string }[] };
  const names = new Set([
    ...catalog.apps.flatMap((a) => /^([a-z0-9-]+)\/icon\.svg$/.exec(a.icon ?? "")?.[1] ?? []),
    ...readdirSync(join(publicDir, "apps")).filter((name) => existsSync(join(publicDir, "apps", name, "did.json"))),
    ...unpublished(publicDir).map((a) => a.dir),
  ]);
  const icons = new Map<string, string>();
  for (const name of names) {
    const icon = join(APPS, name, "public/icon.svg");
    if (existsSync(icon) && !existsSync(join(publicDir, "apps", name, "icon.svg"))) icons.set(`/apps/${name}/icon.svg`, icon);
  }
  return icons;
}

export function altoAppIcons(): Plugin {
  let publicDir = "";
  let outDir = "";
  return {
    name: "alto-app-icons",
    configResolved(config) {
      publicDir = config.publicDir;
      outDir = resolve(config.root, config.build.outDir);
      checkCatalog(publicDir);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0]!;
        if (path === UNPUBLISHED) {
          res.setHeader("Content-Type", "application/json");
          return res.end(JSON.stringify({ apps: unpublished(publicDir).map(({ dir: _, ...a }) => a) }));
        }
        // A store app's builds are uploaded to production alone, so its feed is relayed from there: the store's apps
        // open here, and fork into App drafts, from the builds production lists. An app made on alto-os.com: its feed.json there.
        const feed = /^\/apps\/([a-z0-9-]+\/(?:updates|feed)\.json)$/.exec(path)?.[1];
        if (feed && !existsSync(join(publicDir, "apps", feed))) {
          return void fetch(feed.endsWith("/feed.json") ? `https://${NEW_HOST}/apps/${feed}` : FEEDS + feed).then(
            async (from) => {
              res.statusCode = from.status;
              res.setHeader("Content-Type", from.headers.get("content-type") ?? "application/json");
              res.end(Buffer.from(await from.arrayBuffer()));
            },
            () => {
              res.statusCode = 502;
              res.end();
            },
          );
        }
        const icon = appIcons(publicDir).get(path);
        if (!icon) return next();
        res.setHeader("Content-Type", "image/svg+xml");
        res.end(readFileSync(icon));
      });
    },
    // After the bundle is written, so the service worker (scripts/build/pwa.ts) neither precaches them nor changes with them,
    // as with the rest of workers/dashboard/public/apps/.
    writeBundle() {
      for (const [path, icon] of appIcons(publicDir)) {
        const to = join(outDir, path);
        mkdirSync(dirname(to), { recursive: true });
        copyFileSync(icon, to);
      }
      mkdirSync(join(outDir, "apps"), { recursive: true });
      writeFileSync(join(outDir, UNPUBLISHED), JSON.stringify({ apps: unpublished(publicDir).map(({ dir: _, ...a }) => a) }));
    },
  };
}
