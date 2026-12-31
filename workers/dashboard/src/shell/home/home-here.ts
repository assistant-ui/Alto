// What Home is made of on this device: the apps, their files, and how the person laid it out. In memory once read, so that
// Home has it at once as Alto starts (shell/start.ts) and each time it opens, and read again whenever some of it changes.
import type { AppSummary } from "../../apps/records/model";
import { listApps, onAppsChanged } from "../../apps/records/store";
import { onPersonHere, personHere } from "../../account/person-here";
import { hiddenLiveWorkers, listLiveFiles, onLiveFilesChanged, type LiveFile } from "../../files/livefile/records";
import { shownPins } from "./home-sync";
import { getHomeLayout, getHomePins, type HomePin, type SavedHome } from "./layout";

export interface HomeHere {
  apps: AppSummary[];
  liveFiles: LiveFile[];
  hidden: Set<string>;
  layout: SavedHome;
  pins: HomePin[];
}

let last: HomeHere | undefined;
onPersonHere(() => (last = undefined));
/** As last read, of who is here; undefined before that. */
export const homeNow = (): HomeHere | undefined => last;

type Watcher = { got: (home: HomeHere) => void; failed: (e: Error) => void };
const watchers = new Set<Watcher>();
let turn = 0;
let listening = false;

/** Reads it, and tells whoever watches. */
export async function readHome(): Promise<void> {
  if (!listening) {
    listening = true;
    onAppsChanged(() => void readHome());
    onLiveFilesChanged(() => void readHome());
  }
  const mine = ++turn;
  const who = personHere();
  try {
    const [apps, liveFiles, hidden, layout, pins] = await Promise.all([listApps(), listLiveFiles(), hiddenLiveWorkers(), getHomeLayout(), getHomePins().then(shownPins)]);
    const home = { apps, liveFiles, hidden, layout, pins };
    if (mine !== turn) return;
    if (who === personHere()) last = home;
    for (const w of watchers) w.got(home);
  } catch (e) {
    if (mine === turn) for (const w of watchers) w.failed(e as Error);
  }
}

/** Hears each reading, until the function it answers is called. */
export function watchHome(w: Watcher): () => void {
  watchers.add(w);
  return () => void watchers.delete(w);
}
