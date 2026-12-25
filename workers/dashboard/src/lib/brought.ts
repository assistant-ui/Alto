// Apps that are only opened, not added (InstalledApp.brought): one from a link (ShareOpen.tsx, a file someone shared), or
// one another app made and hands over (app-install.ts). It runs in its tab as any app does, apart from everything, waits for
// the first press (first-open.ts) and asks for each permission. It isn't on Home, in Library's apps or in Search, goes to no
// other device, holds no role and sends no notices. A bar over it says so, with Add (OpenedBar.tsx); its tab's menu has Add too.
//
// It stays in Recents for KEPT_MS after it was last open, then goes with what it kept on this device. One with a file of
// the person's (an app that keeps files, or a file on a host) stays: only they delete what they made.
import { useEffect, useState } from "react";
import { getApp, listApps, onAppsChanged, setHomeHidden, updateApp, type AppSummary } from "./apps";
import { addedByPerson } from "./first-open";
import { getLiveFile, isAppItself, listLiveFiles, liveFilesOf, removeAppsConfirm } from "./live-files";
import { authorLine } from "./publisher";
import { removeApps } from "./remove-app";
import { say } from "./say";
import { shownName } from "./shown-name";
import { isStartId, startAppId, startId } from "./tab-ids";
import { onTabsClosed, openAnywhere } from "./tabs";

const DAYS = 30;
const KEPT_MS = DAYS * 24 * 3600_000;

/** The apps the person has: not the ones only opened. */
export const mine = <T extends Pick<AppSummary, "brought">>(apps: readonly T[]): T[] => apps.filter((a) => !a.brought);

const appOfTab = async (id: string) => (isStartId(id) ? startAppId(id) : (await getLiveFile(id))?.app);

/** The app of tab `id`, while it is only opened. */
export function useBrought(id: string | undefined): AppSummary | undefined {
  const [app, setApp] = useState<AppSummary>();
  useEffect(() => {
    let stale = false;
    const read = () =>
      void (async () => {
        const of = id === undefined ? undefined : await appOfTab(id);
        const found = of === undefined ? undefined : (await listApps()).find((a) => a.id === of);
        if (!stale) setApp(found?.brought ? found : undefined);
      })().catch(() => {});
    read();
    const off = onAppsChanged(read);
    return () => {
      stale = true;
      off();
    };
  }, [id]);
  return app;
}

/** Its name in Alto's words, and who handed it over and who made it, each as Alto checked it (`verifiedId`: the DID its sandbox just did). */
export const broughtName = (app: AppSummary) => shownName(app.name, app.bundleId);
export const broughtFrom = (app: AppSummary, verifiedId?: string) => `${app.brought?.by ? `From ${shownName(app.brought.by.name, app.brought.by.did)}` : "From a link"}. ${authorLine({ ...app, verifiedId })}`;

/** Add: it is the person's from now on, and on Home. */
export async function addBrought(app: AppSummary): Promise<void> {
  await addedByPerson(app.id);
  await setHomeHidden([app.id], false);
  say(`${broughtName(app)} is on your Home`);
}

/** Its bar, closed: it stays so. */
export const quietBrought = (app: AppSummary): Promise<void> => updateApp(app.id, { brought: { ...app.brought!, quiet: true } }, { notify: true, when: (a) => !!a.brought });

/** Whether it goes by itself: it has nothing but itself here, no file of the person's. */
async function goes(app: AppSummary): Promise<boolean> {
  const files = await liveFilesOf(app.id);
  return files.every((f) => f.kind === "local" && !f.live && !f.actor && isAppItself(app, f, files));
}

/** At start: the ones not opened for KEPT_MS go, and the first time a tab of one closes says how long it stays. */
export function watchBrought(): void {
  onTabsClosed((ids) => {
    void (async () => {
      const files = await listLiveFiles();
      for (const id of new Set(ids.map((tab) => (isStartId(tab) ? startAppId(tab) : files.find((f) => f.id === tab)?.app)))) {
        const app = id && (await getApp(id));
        if (!app || !app.brought || app.brought.told || !(await goes(app))) continue;
        await updateApp(app.id, { brought: { ...app.brought, told: true } }, { when: (a) => !!a.brought });
        say(`${broughtName(app)} stays in Recents for ${DAYS} days`);
      }
    })().catch(() => {});
  });
  const sweep = async () => {
    for (const app of (await listApps()).filter((a) => a.brought)) {
      const files = await liveFilesOf(app.id);
      const last = Math.max(app.brought!.at, ...files.map((f) => Math.max(f.openedAt ?? 0, f.createdAt)));
      if (Date.now() - last < KEPT_MS || !(await goes(app))) continue;
      if ((await Promise.all([startId(app.id), ...files.map((f) => f.id)].map(openAnywhere))).includes(true)) continue;
      const { local } = await removeAppsConfirm([app]);
      await removeApps([{ id: app.id, local: local[0]!, install: app.install }]);
    }
  };
  setTimeout(() => void sweep().catch(() => {}), 20_000);
}
