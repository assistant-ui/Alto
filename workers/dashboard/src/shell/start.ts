// What the first picture has of the last one. All of it is on this device, but most of it in IndexedDB: drawn without it, Alto
// would start empty and fill up a moment later, on every reload.
import { listApps } from "../apps/records/store";
import { personHere } from "../account/person-here";
import { iconsIn } from "../components/icon-set";
import { keptFiles } from "../files/listing/kept-files";
import { listLiveFiles } from "../files/livefile/records";
import { readHome } from "./home/home-here";
import { tabInfoOf } from "./tabs/tab-info";
import { getTabs, setTabInfo } from "./tabs/tabs";

/** How long the first picture waits at most: past it, what isn't read comes in as it is. */
const FIRST_MS = 150;

/** The open tabs' names and icons. */
async function readTabs(): Promise<void> {
  const [apps, files] = await Promise.all([listApps(), listLiveFiles()]);
  const byId = new Map(apps.map((a) => [a.id, a]));
  const open = new Set(getTabs());
  for (const file of files) {
    const app = open.has(file.id) && byId.get(file.app);
    if (app) setTabInfo(file.id, tabInfoOf(app, file, files));
  }
}

/** Whether this browser was here before, with somebody or with nobody signed in: a first visit has nothing to wait for. */
export const wasHere = (): boolean => personHere() !== undefined;

/** Until that is in memory. It never fails. */
export const firstReady = (): Promise<unknown> =>
  Promise.race([Promise.allSettled([keptFiles(), window.altoFirstRoute === "file" ? undefined : readHome(), readTabs(), iconsIn()]), new Promise((late) => setTimeout(late, FIRST_MS))]);
