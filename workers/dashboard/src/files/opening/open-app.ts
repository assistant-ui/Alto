import { noteAppOpened } from "../../apps/records/opened-apps";
import { askHostsAgain } from "../../runtime/live-workers/hosts";
import { getApp } from "../../apps/records/store";
import type { InstalledApp } from "../../apps/records/model";
import { pressedInAlto } from "../../runtime/permissions/first-open";
import { backendApp } from "../../runtime/backend/app";
import { newLiveWorker } from "../../runtime/live-workers/files";
import { CloudError } from "../../platform/cloud/request";
import { personHere } from "../../account/person-here";
import { signingIn } from "../../account/sign-in/sign-in";
import { findLiveWorkerLiveFile, liveFilesOf, hiddenLiveWorkers, type LiveFile } from "../livefile/records";
import { untouched } from "../livefile/blank";
import { newLiveFile } from "../livefile/create";
import { rememberHome } from "../livefile/hosts";
import { firstClass } from "../picker/picker";
import { getTabs } from "../../shell/tabs/tabs";
import { startId } from "../../shell/tabs/tab-ids";
import { looksUp } from "../../platform/telemetry/timing-watch";
import { homeFiles } from "../listing/entries";
import { liveFileForLiveWorker, openHomeFile } from "./open-file";
import { beginsInPage } from "../drafts/guest-files";
import { keepsFilesOnHosts, newFile } from "../create";
import { knownTrash } from "../trash/entries";
import { askHosts, hostOf, homeAt, goWithout, wentWithout, sayOther } from "./hosts";

/**
 * Where opening a file-based app goes: its tab when one is open, its start
 * page's or else its file's used last; else its start page, a new tab. `tabs`: the open tabs' ids.
 */
function fileAppTab(appId: string, liveFiles: readonly LiveFile[], tabs: readonly string[]): string {
  const start = startId(appId);
  if (tabs.includes(start)) return start;
  const open = liveFiles.filter((g) => g.app === appId && tabs.includes(g.id));
  const last = open.sort((a, b) => (b.openedAt ?? b.createdAt) - (a.openedAt ?? a.createdAt))[0];
  return last?.id ?? start;
}

/**
 * What opening an app (from Home, Apps, the App Store or an install link) does: the tab id to go
 * to. A file-based app (alto.extension) goes to its open tab, else its start page, where the person picks
 * or makes a file. Any other app opens its home file (alto.home), else its last-used file or workspace, else a new one.
 * Undefined when the person said not now to a question about it (goWithout): nothing opens, and nothing went wrong.
 */
export function openApp(appId: string): Promise<string | undefined> {
  // One at a time per app: a second press while its hosts are asked neither asks the person twice nor makes two files.
  let run = openings.get(appId);
  if (!run) {
    // The person asks anew: a host that just ran out of time may be on by now.
    askHostsAgain();
    const found = looksUp();
    run = (async () => {
      await pressedInAlto(appId);
      const id = await whereAppOpens(appId, true);
      const app = id === undefined ? undefined : await getApp(appId);
      if (id && app && !app.extension) void sayOther(app, id).catch(() => {});
      // It is in the sidebar's Recents from now.
      if (id) noteAppOpened(appId);
      return found(id);
    })().finally(() => openings.delete(appId));
    openings.set(appId, run);
  }
  return run;
}
const openings = new Map<string, Promise<string | undefined>>();

/**
 * Where openApp goes when that is a file there already, without making one (undefined otherwise): what a press on the
 * app starts loading before its click.
 */
export function findOpen(appId: string): Promise<string | undefined> {
  return whereAppOpens(appId, false);
}

/** Whether opening the app makes a file when it has none (whereAppOpens): any app but a file-based one, which opens on its start page. */
export const openMakesFile = (app: InstalledApp): boolean => !app.extension;

async function whereAppOpens(appId: string, make: boolean): Promise<string | undefined> {
  const app = await getApp(appId);
  if (!app) throw new Error("That app is gone.");
  // A tab left open on a file in Trash, or one the person is off, isn't where the app opens.
  if (app.extension) return fileAppTab(app.id, (await liveFilesOf(app.id)).filter((g) => !g.unlisted && (!g.actor || !knownTrash().has(g.actor))), getTabs());
  if (!app.home) {
    const [localFiles, hidden] = await Promise.all([liveFilesOf(app.id), hiddenLiveWorkers()]);
    const local = homeFiles([app], localFiles, new Map(), { hidden, trashed: knownTrash() });
    // Every local live file has `at > 0` and sorts ahead of remote-only entries (`at` undefined), so it wins without a network read.
    if (local.length) return make ? openHomeFile(local[0]) : local[0].liveFile?.id;
    if (!make) return undefined;
  }
  if (app.home) {
    if (make) return homeOf(app);
    const at = await homeAt(app, askHosts(app));
    if ("liveFile" in at) return at.liveFile;
    return at.liveWorker && (await findLiveWorkerLiveFile(app.id, at.liveWorker))?.id;
  }
  const hosts = askHosts(app);
  const list = async () => {
    const all = await Promise.all(hosts.lists().map(async (l) => ({ host: l.host, entries: await l.entries })));
    const entries = all.flatMap((l) => l.entries ?? []);
    return { missing: all.filter((l) => !l.entries).map((l) => l.host), own: homeFiles([app], await liveFilesOf(app.id), new Map([[app.id, entries]]), { hidden: await hiddenLiveWorkers(), trashed: knownTrash() }) };
  };
  for (;;) {
    const { own } = await list();
    // Newest first: the one opened last here.
    if (own.length) return openHomeFile(own[0]);
    const go = await goWithout(app, hosts, async () => {
      const now = await list();
      return now.own.length ? undefined : { missing: firstClass(app) ? now.missing : [] };
    });
    if (go === "found") continue;
    if (!go) return undefined;
    const id = await newFile(app, go.host);
    await wentWithout(id, go.missing);
    return id;
  }
}

/** A home app's one file (homeAt), made where no host has it yet; undefined on a no (goWithout). */
async function homeOf(app: InstalledApp): Promise<string | undefined> {
  const hosts = askHosts(app);
  for (;;) {
    const at = await homeAt(app, hosts);
    if ("liveFile" in at) return at.liveFile;
    let liveWorker = at.liveWorker;
    let without: string[] = [];
    if (!liveWorker) {
      // It may be on a host that didn't answer: never silently a second home file, nor another file in its place.
      const go = await goWithout(app, hosts, async () => {
        const now = await homeAt(app, hosts);
        return "liveFile" in now || now.liveWorker ? undefined : now;
      });
      if (go === "found") continue;
      if (!go) return undefined;
      without = go.missing;
      liveWorker = go.other;
      const cls = firstClass(app);
      if (!liveWorker && !cls) throw new Error(`${app.name} has no home file on any host yet.`);
      try {
        liveWorker ??= (await newLiveWorker(backendApp(app), cls!, { home: true, host: go.host })).id;
      } catch (e) {
        // No host to make the home file on (signed out of the cloud, or no cloud here): the app opens on a file on this
        // device, the one it has or a new one, as New does (newFile), and works there or says why it can't.
        if (!(e instanceof CloudError) || (e.code !== "signed-out" && e.code !== "no-cloud")) throw e;
        if (e.code === "signed-out" && keepsFilesOnHosts(app)) return startId(app.id);
        const [local] = homeFiles([app], await liveFilesOf(app.id), new Map(), { hidden: await hiddenLiveWorkers(), trashed: knownTrash() });
        const id = local ? await openHomeFile(local) : (await newLiveFile(app, beginsInPage(app))).id;
        await wentWithout(id, without);
        return id;
      }
    }
    const id = await liveFileForLiveWorker(app, liveWorker);
    await rememberHome(app.bundleId, hostOf(liveWorker), liveWorker);
    await wentWithout(id, without);
    return id;
  }
}

/**
 * The home file that takes the tab of `g`, which began in its page before the person signed in and is untouched still: theirs, if
 * a host says that it has one (homeAt), in time or, with `late`, whenever it does. None is made, and nothing is asked of them.
 * With nobody signed in, no host is asked.
 */
export async function homeInstead(app: InstalledApp, g: LiveFile, late = false): Promise<string | undefined> {
  if (!app.home || !untouched(g) || !(signingIn() || personHere())) return undefined;
  const hosts = askHosts(app);
  for (;;) {
    const at = await homeAt(app, hosts);
    if ("liveFile" in at) return at.liveFile;
    if (at.liveWorker) {
      const id = await liveFileForLiveWorker(app, at.liveWorker);
      await rememberHome(app.bundleId, hostOf(at.liveWorker), at.liveWorker);
      return id;
    }
    if (!late || !(await hosts.next())) return undefined;
  }
}
