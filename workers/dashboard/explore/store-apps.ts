// The App Store's apps for the explore page, as the module "virtual:store-apps": each app's name, description, what it
// needs, publisher and the appOS APIs its manifest lists, read from the catalog (public/apps/catalog.json) when the page is built, then the apps that are coming soon (SOON). The catalog itself is for members
// (workers/dashboard/store.ts), so the page can't fetch it, and only what the page shows is copied: no DID, feed or
// bundle. Each app's icon is the store's own (apps/<app>/public/icon.svg, or the store's copy in public/apps/ for an app
// not in this repository), inlined as a data: URL, so the page keeps no copy of its own and loads none from /apps/.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

const dashboard = join(import.meta.dirname, "..");
const catalog = join(dashboard, "public/apps/catalog.json");
const ID = "virtual:store-apps";

/** The appOS APIs the app's manifest lists (appos.apis), for an app in this repository (apps/<its feed's folder>/). */
function apis(feed: string): string[] | undefined {
  const manifest = join(dashboard, "../../apps", feed.split("/")[0]!, "manifest.json");
  if (/^[a-z]+:/i.test(feed) || !existsSync(manifest)) return undefined;
  return (JSON.parse(readFileSync(manifest, "utf8")) as { appos?: { apis?: string[] } }).appos?.apis;
}

/**
 * Apps in this repository (apps/<folder>/) that are not in the App Store yet, and the shelf each goes on. The explore
 * page shows them as coming soon, with no way to add them. One leaves this list when it is published and the catalog
 * lists it.
 */
const SOON: Record<string, string> = { baseline: "create", frame: "create", mail: "accounts", slides: "create" };

/** Such an app, from its manifest: its publisher is its did:web DID's host. */
function soon([folder, category]: [string, string]) {
  const file = join(dashboard, "../../apps", folder, "manifest.json");
  const { name, description, appos } = JSON.parse(readFileSync(file, "utf8")) as { name: string; description: string; appos: { did: string; apis?: string[] } };
  return { name, category, description, publisher: appos.did.split(":")[2]!, apis: appos.apis, icon: `${folder}/icon.svg`, soon: true };
}

/**
 * The file of a catalog icon (`<app>/icon.svg`, under /apps/): the store's copy in public/apps/ when it has one, else the
 * app's own, which scripts/app-icons.ts serves there.
 */
const iconFile = (icon: string) => {
  const copy = join(dashboard, "public/apps", icon);
  const [app, ...rest] = icon.split("/");
  return existsSync(copy) ? copy : join(dashboard, "../../apps", app!, "public", ...rest);
};

export function storeApps(): Plugin {
  return {
    name: "appos-store-apps",
    resolveId: (id) => (id === ID ? "\0" + ID : undefined),
    load(id) {
      if (id !== "\0" + ID) return;
      this.addWatchFile(catalog);
      const { apps } = JSON.parse(readFileSync(catalog, "utf8")) as { apps: { name: string; category: string; description: string; needs?: string; publisher: string; feed: string; icon?: string }[] };
      const listed = apps.map(({ name, category, description, needs, publisher, feed, icon }) => ({ name, category, description, needs, publisher, apis: apis(feed), icon }));
      const all = [...listed, ...Object.entries(SOON).map(soon)].map(({ icon, ...app }) => {
        const file = icon && iconFile(icon);
        if (!file || !existsSync(file)) return app;
        this.addWatchFile(file);
        return { ...app, icon: `data:image/svg+xml,${encodeURIComponent(readFileSync(file, "utf8"))}` };
      });
      return `export default ${JSON.stringify(all)};\n`;
    },
  };
}
