// What Alto's own store shows beside everyone's list, for whoever the server lets read it: the apps offered to the team
// alone, which the catalog has for the team, and the ones not published yet. And the tools an app's
// files serve agents. The shell's page draws both, and the Explore app is handed them
// (alto:store-rows, alto:store-tools): rows and tools, never who the person is or why they get them.
import apps from "virtual:store-apps";
import { copiesOf } from "../../../app-moves";
import type { App, Tool } from "../../../explore/app-details";
import { listApps } from "../records/store";
import type { AppSummary, InstalledApp } from "../records/model";
import { loadCatalog, loadUnpublished, storeTools, type CatalogApp } from "./catalog";
import { CloudError } from "../../platform/cloud/request";
import { isExploreApp } from "./public-apps";
import { storeRole } from "./store-role";

/** The rows that aren't in everyone's list. `here`: the person's apps. */
export function rowsBeside(catalog: readonly CatalogApp[], unpublished: readonly CatalogApp[], here: (did: string) => AppSummary | undefined): App[] {
  const listed = new Set(apps.map((a) => a.did));
  const row = ({ id, name, category = "", description, needs, publisher, icon }: CatalogApp): App => ({ name, did: id, category, description, needs, publisher, icon, team: true });
  return [
    ...catalog.filter((c) => !listed.has(c.id)).map(row),
    // One with no build uploaded, and no copy here, has nothing to add.
    ...unpublished.map((c) => ({ ...row(c), soon: !c.latest && !here(c.id) })),
    // Not the app that is this list.
  ].filter((app) => !isExploreApp(app.did));
}

/** Each app's tools as they were read, by its DID, so its details open again without another read. */
const TOOLS = new Map<string, Promise<Tool[] | null>>();
function toolsOf(c: CatalogApp): Promise<Tool[] | null> {
  const read = TOOLS.get(c.id) ?? storeTools(c).catch(() => null);
  TOOLS.set(c.id, read);
  return read;
}

/** Only Alto's own Explore, by its DID, and only while it is the person's store: any other hears no more than that. */
async function mustBeExplore(asker: InstalledApp): Promise<void> {
  if (!isExploreApp(asker.bundleId) || !(await storeRole.is(asker.bundleId, true))) throw new CloudError("forbidden", "Only Explore, while it is the person's store, asks this.");
}

const lists = () => Promise.all([loadCatalog().catch(() => []), loadUnpublished().catch(() => [])]);

/** alto:store-rows. A list the server doesn't let this person read adds nothing. `catalog`: whether they may read the list itself, which has a row then. */
export async function rowsFor(asker: InstalledApp): Promise<{ apps: App[]; catalog: boolean }> {
  await mustBeExplore(asker);
  const [catalog, unpublished] = await lists();
  return { apps: rowsBeside(catalog, unpublished, copiesOf(await listApps())), catalog: catalog.length > 0 };
}

/** alto:store-tools: null for an app that lists none, or that isn't in the person's lists. */
export async function toolsFor(asker: InstalledApp, did: unknown): Promise<Tool[] | null> {
  await mustBeExplore(asker);
  const c = (await lists()).flat().find((a) => a.id === did);
  return c ? toolsOf(c) : null;
}
