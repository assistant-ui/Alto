// The App Store's icons at /apps/<app>/icon.svg, from each app's own (apps/<app>/public/icon.svg) rather than a second
// copy in the dashboard's public/apps/: for each app its catalog (public/apps/catalog.json) shows with that icon, or
// whose DID document is public/apps/<app>/did.json. Copied into production builds, and served by the dev server.
// Also checks, in dev and at build, that the catalog agrees with the apps and with the store's folder list (checkCatalog),
// and serves the apps the catalog doesn't list yet beside it, at /apps/unpublished.json (unpublished).
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Plugin } from "vite";
import { STORE_ONLY_DIRS } from "../workers/dashboard/store.ts";
import { DRAW_ENTRY } from "../workers/dashboard/src/lib/public-apps.ts";

const APPS = join(import.meta.dirname, "../apps");
const OWN_DID = "did:web:appos.assistant-ui.workers.dev:apps:";
const FEEDS = "https://appos.assistant-ui.workers.dev/apps/";
/** Listed with its feed here but public, not store-only (workers/dashboard/store.ts): Draw's links predate the store. */
const PUBLIC_LISTED = new Set(["draw"]);

/**
 * Throws when public/apps/catalog.json disagrees with what it lists: an app in apps/ under another DID or feed than its
 * manifest's, an app this dashboard is the DID host of without its DID document beside the catalog or at another feed,
 * or a store-only folder (workers/dashboard/store.ts STORE_ONLY_DIRS) other than the listed apps hosted elsewhere.
 */
export function checkCatalog(publicDir: string) {
  const catalog = JSON.parse(readFileSync(join(publicDir, "apps/catalog.json"), "utf8")) as { apps: { id: string; name: string; feed: string; bundle: string }[] };
  const wrong: string[] = [];
  const elsewhere = new Set<string>();
  for (const app of catalog.apps) {
    if (/^[a-z]+:/i.test(app.feed)) continue;
    const dir = app.feed.split("/")[0]!;
    const manifest = join(APPS, dir, "manifest.json");
    if (existsSync(manifest)) {
      const { appos } = JSON.parse(readFileSync(manifest, "utf8")) as { appos?: { did?: string; update?: string } };
      if (appos?.did !== app.id) wrong.push(`${app.name} is listed as ${app.id}; apps/${dir}/manifest.json says ${appos?.did}.`);
      if (appos?.update !== FEEDS + app.feed) wrong.push(`${app.name}'s feed is listed as ${FEEDS + app.feed}; apps/${dir}/manifest.json says ${appos?.update}.`);
    }
    if (!app.id.startsWith(OWN_DID)) {
      elsewhere.add(dir);
      continue;
    }
    const name = app.id.slice(OWN_DID.length);
    if (app.feed !== `${name}/updates.json` || app.bundle !== `${name}/${name}.swbn`) wrong.push(`${app.name} (${app.id}) is listed at ${app.feed} and ${app.bundle}, not ${name}/.`);
    const did = join(publicDir, "apps", name, "did.json");
    if (!existsSync(did)) wrong.push(`${app.name} (${app.id}) has no DID document at public/apps/${name}/did.json.`);
    else if ((JSON.parse(readFileSync(did, "utf8")) as { id?: string }).id !== app.id) wrong.push(`public/apps/${name}/did.json isn't ${app.id}'s.`);
  }
  const storeOnly = [...elsewhere].filter((dir) => !PUBLIC_LISTED.has(dir));
  for (const dir of storeOnly) if (!STORE_ONLY_DIRS.has(dir)) wrong.push(`/apps/${dir}/ is listed only in the store: add it to STORE_ONLY_DIRS (workers/dashboard/store.ts).`);
  for (const dir of STORE_ONLY_DIRS) if (!storeOnly.includes(dir)) wrong.push(`STORE_ONLY_DIRS (workers/dashboard/store.ts) names ${dir}, which the catalog doesn't list.`);
  // The entries everyone gets are the catalog's own, word for word (workers/dashboard/src/lib/public-apps.ts).
  for (const own of [DRAW_ENTRY]) {
    const listed = (catalog.apps as unknown as Record<string, unknown>[]).find((a) => a.id === own.id);
    const same = listed && Object.keys(listed).length === Object.keys(own).length && Object.entries(own).every(([k, v]) => listed[k] === v);
    if (!same) wrong.push(`${own.name}'s entry in workers/dashboard/src/lib/public-apps.ts isn't the catalog's: copy it from catalog.json.`);
  }
  if (wrong.length) throw new Error(`The App Store catalog (${join(publicDir, "apps/catalog.json")}) disagrees with the apps:\n  ${wrong.join("\n  ")}`);
}

/**
 * The apps in apps/ that the catalog doesn't list yet, as catalog entries: each one this dashboard is the DID host of,
 * from its manifest, at the feed and bundle it has once a build is uploaded (workers/dashboard/store-uploads.ts OWN_APP).
 * Developer lists them for members (/apps/unpublished.json, a store path: workers/dashboard/store.ts). An app leaves
 * when the catalog lists it.
 */
function unpublished(publicDir: string) {
  const catalog = JSON.parse(readFileSync(join(publicDir, "apps/catalog.json"), "utf8")) as { apps: { id: string }[] };
  const listed = new Set(catalog.apps.map((a) => a.id));
  return readdirSync(APPS).flatMap((dir) => {
    const manifest = join(APPS, dir, "manifest.json");
    if (!existsSync(manifest)) return [];
    const { name, description, appos } = JSON.parse(readFileSync(manifest, "utf8")) as { name: string; description?: string; appos?: { did?: string } };
    if (appos?.did !== OWN_DID + dir || listed.has(appos.did)) return [];
    return [{ id: appos.did, name, description, icon: `${dir}/icon.svg`, publisher: "appos.assistant-ui.workers.dev", feed: `${dir}/updates.json`, bundle: `${dir}/${dir}.swbn` }];
  });
}
const UNPUBLISHED = "/apps/unpublished.json";

/** Each icon's path on the site ("/apps/riff/icon.svg") and the file it is. */
function appIcons(publicDir: string): Map<string, string> {
  const catalog = JSON.parse(readFileSync(join(publicDir, "apps/catalog.json"), "utf8")) as { apps: { icon?: string }[] };
  const names = new Set([
    ...catalog.apps.flatMap((a) => /^([a-z0-9-]+)\/icon\.svg$/.exec(a.icon ?? "")?.[1] ?? []),
    ...readdirSync(join(publicDir, "apps")).filter((name) => existsSync(join(publicDir, "apps", name, "did.json"))),
    ...unpublished(publicDir).map((a) => a.id.slice(OWN_DID.length)),
  ]);
  const icons = new Map<string, string>();
  for (const name of names) {
    const icon = join(APPS, name, "public/icon.svg");
    if (existsSync(icon) && !existsSync(join(publicDir, "apps", name, "icon.svg"))) icons.set(`/apps/${name}/icon.svg`, icon);
  }
  return icons;
}

export function apposAppIcons(): Plugin {
  let publicDir = "";
  let outDir = "";
  return {
    name: "appos-app-icons",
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
          return res.end(JSON.stringify({ apps: unpublished(publicDir) }));
        }
        // A store app's builds are uploaded to production alone, so its feed is relayed from there: the store's apps
        // open here, and fork into Drafts, from the builds production lists.
        const feed = /^\/apps\/([a-z0-9-]+\/updates\.json)$/.exec(path)?.[1];
        if (feed && !existsSync(join(publicDir, "apps", feed))) {
          return void fetch(FEEDS + feed).then(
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
    // After the bundle is written, so the service worker (scripts/pwa.ts) neither precaches them nor changes with them,
    // as with the rest of workers/dashboard/public/apps/.
    writeBundle() {
      for (const [path, icon] of appIcons(publicDir)) {
        const to = join(outDir, path);
        mkdirSync(dirname(to), { recursive: true });
        copyFileSync(icon, to);
      }
      mkdirSync(join(outDir, "apps"), { recursive: true });
      writeFileSync(join(outDir, UNPUBLISHED), JSON.stringify({ apps: unpublished(publicDir) }));
    },
  };
}
