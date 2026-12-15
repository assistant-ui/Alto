// The App Store's apps for the explore page, as the module "virtual:store-apps": each app's name, description, what it
// needs, publisher and the appOS APIs its manifest lists, read from the catalog (public/apps/catalog.json) when the page is built. The catalog itself is for members
// (workers/dashboard/store.ts), so the page can't fetch it, and only what the page shows is copied: no DID, feed or
// bundle. The page draws each app's icon itself (./AppIcon.tsx).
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

export function storeApps(): Plugin {
  return {
    name: "appos-store-apps",
    resolveId: (id) => (id === ID ? "\0" + ID : undefined),
    load(id) {
      if (id !== "\0" + ID) return;
      this.addWatchFile(catalog);
      const { apps } = JSON.parse(readFileSync(catalog, "utf8")) as { apps: { name: string; description: string; needs?: string; publisher: string; feed: string }[] };
      return `export default ${JSON.stringify(apps.map(({ name, description, needs, publisher, feed }) => ({ name, description, needs, publisher, apis: apis(feed) })))};\n`;
    },
  };
}
