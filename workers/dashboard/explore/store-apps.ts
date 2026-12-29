// The App Store's apps for the explore page, as the module "virtual:store-apps": each app's name, DID, description, what it
// needs, publisher and the Alto APIs its manifest lists, read from the catalog (public/apps/catalog.json) when the page is built, then the apps that are coming soon (SOON). The catalog itself is for members
// (workers/dashboard/store.ts), so the page can't fetch it, and only what the page shows is copied: no feed or
// bundle. The apps offered to the team alone (TEAM_ONLY_DIRS) are left out. Each app's icon is the store's own (apps/<app>/public/icon.svg, or the store's copy in public/apps/ for an app
// not in this repository), inlined as a data: URL, so the page keeps no copy of its own and loads none from /apps/.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";
import { searchName } from "../former-names.ts";
import { TEAM_ONLY_DIRS } from "../team-apps.ts";
import { STORE_NAME } from "../src/name.ts";
import { LANGUAGES } from "./strings.ts";
import { escape, writeWords } from "./words.ts";

const dashboard = join(import.meta.dirname, "..");
const catalog = join(dashboard, "public/apps/catalog.json");
const ID = "virtual:store-apps";

/** The Alto APIs the app's manifest lists (alto.apis), for an app in this repository (apps/<its feed's folder>/). */
function apis(feed: string): string[] | undefined {
  const manifest = join(dashboard, "../../apps", feed.split("/")[0]!, "manifest.json");
  if (/^[a-z]+:/i.test(feed) || !existsSync(manifest)) return undefined;
  return (JSON.parse(readFileSync(manifest, "utf8")) as { alto?: { apis?: string[] } }).alto?.apis;
}

/**
 * Apps in this repository (apps/<folder>/) that are not in the App Store yet, and the shelf each goes on. The explore
 * page shows them as coming soon, with no way to add them. One leaves this list when it is published and the catalog
 * lists it.
 */
const SOON: Record<string, string> = {};

/** Such an app, from its manifest: its publisher is its did:web DID's host. */
function soon([folder, category]: [string, string]) {
  const file = join(dashboard, "../../apps", folder, "manifest.json");
  const { name, description, alto: fields } = JSON.parse(readFileSync(file, "utf8")) as { name: string; description: string; alto: { did: string; apis?: string[] } };
  return { name, did: fields.did, category, description, publisher: fields.did.split(":")[2]!, apis: fields.apis, icon: `${folder}/icon.svg`, soon: true };
}

/**
 * The file of a catalog icon (`<app>/icon.svg`, under /apps/): the store's copy in public/apps/ when it has one, else the
 * app's own, which scripts/apps/app-icons.ts serves there.
 */
const iconFile = (icon: string) => {
  const copy = join(dashboard, "public/apps", icon);
  const [app, ...rest] = icon.split("/");
  return existsSync(copy) ? copy : join(dashboard, "../../apps", app!, "public", ...rest);
};

/** `files`: also the list as a file, /explore/list.json, which the Explore app (apps/explore) reads, with the categories' names in each language, as they may be newer than the app's build, and as words (words.ts), beside the landing page (its own build). */
export function storeApps(files = false): Plugin {
  let all: { name: string; did: string; description: string; icon?: string }[] = [];
  let out = "";
  return {
    name: "alto-store-apps",
    configResolved(config) {
      out = resolve(config.root, config.build.outDir);
    },
    generateBundle() {
      if (files) this.emitFile({ type: "asset", fileName: "explore/list.json", source: JSON.stringify({ apps: all, categories: Object.fromEntries(LANGUAGES.map((l) => [l.code, l.strings.categories])) }) });
    },
    writeBundle(_, bundle) {
      if (!files || !bundle["explore/index.html"]) return;
      const rows = [...all].sort((a, b) => a.name.localeCompare(b.name)).map((a) => `<li><a href="/a/${a.did}">${escape(a.name)}</a>: ${escape(a.description)}</li>`);
      writeWords(out, "apps", { title: STORE_NAME, article: `<article class="ex-prose"><h1>${STORE_NAME}</h1><ul>${rows.join("")}</ul></article>` });
    },
    resolveId: (id) => (id === ID ? "\0" + ID : undefined),
    load(id) {
      if (id !== "\0" + ID) return;
      this.addWatchFile(catalog);
      const { apps } = JSON.parse(readFileSync(catalog, "utf8")) as { apps: { id: string; name: string; category: string; description: string; needs?: string; publisher: string; feed: string; icon?: string }[] };
      const listed = apps.filter(({ feed }) => !TEAM_ONLY_DIRS.has(feed.split("/")[0]!)).map(({ id, name, category, description, needs, publisher, feed, icon }) => ({ name, did: id, finds: searchName(name, id), category, description, needs, publisher, apis: apis(feed), icon }));
      all = [...listed, ...Object.entries(SOON).map(soon)].map(({ icon, ...app }) => {
        const file = icon && iconFile(icon);
        if (!file || !existsSync(file)) return app;
        this.addWatchFile(file);
        return { ...app, icon: `data:image/svg+xml,${encodeURIComponent(readFileSync(file, "utf8"))}` };
      });
      return `export default ${JSON.stringify(all)};\n`;
    },
  };
}
