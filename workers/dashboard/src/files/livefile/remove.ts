import { keysOf, removeApp } from "../../apps/records/remove";
import { listApps } from "../../apps/records/store";
import { replaced, sameInstall, type AppSummary } from "../../apps/records/model";
import { ROLE_WORD, assistantNow } from "../../agents/assistant/assistant";
import { accountNow } from "../../account/session";
import { LIVE_FILES, META, HOME_HIDDEN, committed, req, store } from "../../lib/db";
import { setPinned } from "../../lib/pinned";
import { CHAT_ENTRY, mayListFiles } from "../../lib/public-apps";
import { canPublish } from "../../lib/publisher";
import { publishing } from "../../developer/publishing";
import { type LiveFile, invalidateLiveFilesCache, notifyLiveFilesChanged, allLiveFiles, listLiveFiles, getLiveFile, liveFilesOf } from "./records";
import { noteRemoved } from "./removal-log";
import { type Question } from "../../components/file-name";

/** Erases an app origin's own data (localStorage, IndexedDB, caches, OPFS). Rejects with what it couldn't erase. */
export type Eraser = (app: AppSummary) => Promise<void>;

/**
 * Deletes a live file and its data. Local data: when it was the app's last local
 * live file, the app origin's storage is erased first, and an erase that fails
 * keeps the file and throws, so no one is told data went that didn't; otherwise
 * the app is told at its next launch (alto.onLiveFileRemoved), since live files
 * share the origin. A cloud live file leaves this device; the LiveWorker stays on
 * its host. `created`: the createdAt of the file the person was asked about; a new file that took its id since (an
 * app's first file takes the app's id) is not it, and stays. A file that goes is pinned no more, here and below.
 */
export async function deleteLiveFile(id: string, erase: Eraser, created?: number): Promise<void> {
  const g = await getLiveFile(id);
  if (!g) return;
  if (created !== undefined && g.createdAt !== created) throw new Error("That file is gone, and a new one has its place. Nothing was deleted.");
  const rest = (await allLiveFiles()).filter((o) => o.app === g.app && o.id !== g.id);
  const app = (await listApps()).find((a) => a.id === g.app);
  const last = g.kind === "local" && app && !rest.some((o) => o.kind === "local");
  if (last) await erase(app).catch((e: unknown) => {
    throw new Error(`Couldn't delete ${app.name}'s data on this device: ${e instanceof Error ? e.message : String(e)}`);
  });
  await committed((await store("readwrite", LIVE_FILES)).delete(id));
  invalidateLiveFilesCache();
  setPinned(g.id, false);
  if (g.kind === "local" && app && !last) await noteRemoved(g.app, g.id);
  notifyLiveFilesChanged();
}

/**
 * The one confirm before removeAppWithFiles: its data on this device always goes, with any files here; files on hosts
 * stay, and so does the cloud copy of a file shared by link.
 */
export async function removeAppConfirm(app: AppSummary): Promise<Question & { local: string[] }> {
  const { local, ...ask } = await removeAppsConfirm([app]);
  return { ...ask, local: local[0]! };
}

/**
 * Remove's question for one app or several (Home's picked apps), in the same words: what goes on this device, counted
 * now, and `local`, each app's files there, which the removal checks against (removeAppWithFiles).
 */
export async function removeAppsConfirm(apps: AppSummary[]): Promise<Question & { local: string[][] }> {
  const each = await Promise.all(apps.map((a) => liveFilesOf(a.id)));
  const local = each.map(localIds);
  const here = local.reduce((n, l) => n + l.length, 0);
  const [Its, its] = apps.length === 1 ? ["Its", "its"] : ["Their", "their"];
  const text = [
    here === 0 ? `${Its} data on this device is deleted.` : here === 1 ? `${Its} file on this device and ${its} data are deleted.` : `${Its} ${here} files on this device and ${its} data are deleted.`,
    each.some((files, i) => files.length > local[i]!.length) ? `${Its} files on your hosts stay there.` : "",
    // A file shared by link (`live`) is a row here, but its data stays in the Alto cloud for whoever has the link.
    each.some((files) => files.some((f) => f.kind === "local" && f.live)) ? "Files shared by link stay open to anyone with the link." : "",
    // Files and Browse show every file there is, so it is said that none goes with them.
    ...apps.filter((a) => mayListFiles(a.bundleId)).map((a) => `The files ${a.name} lists stay where they are.`),
  ];
  // The assistant (assistant.ts): its place goes back to Chat.
  const now = assistantNow();
  const assistant = apps.find((a) => a.id === now?.app?.id);
  const role = !assistant ? "" : now!.own ? " Ask Alto adds it again." : ` ${assistant.name} is your ${ROLE_WORD}. After this, ${CHAT_ENTRY.name} is.`;
  const title = apps.length === 1 ? `Remove ${apps[0]!.name}?` : `Remove ${apps.length} apps?`;
  const everywhere = accountNow().status === "signed-in" ? ` ${apps.length === 1 ? "It leaves" : "They leave"} Home on all your devices.` : "";
  // Alone, one has nothing here but its view of them.
  const lister = apps.length === 1 && mayListFiles(apps[0]!.bundleId);
  return { names: apps.map((a) => a.name), title, text: (lister ? "Its settings on this device are deleted. Your files stay where they are." : text.filter(Boolean).join(" ")) + everywhere + (await publicPages(apps)) + role, action: "Remove", local };
}

/** Which of `apps` keep a public page of this person's (developer/publish-dialog.tsx), and how to take it down first. Nothing where the cloud doesn't say soon. */
async function publicPages(apps: AppSummary[]): Promise<string> {
  const published = apps.filter((a) => a.publishedAs?.length);
  if (!published.length || accountNow().status !== "signed-in") return "";
  const now = await Promise.race([publishing().catch(() => undefined), new Promise<undefined>((done) => setTimeout(done, 3_000))]);
  const up = published.filter((a) => now?.apps.some((p) => p.page && [a.publishedAs].flat().includes(p.did)));
  if (!up.length) return "";
  const stays = up.length > 1 ? `The public pages of ${new Intl.ListFormat("en").format(up.map((a) => a.name))} stay up.` : `${apps.length > 1 ? `${up[0]!.name}'s` : "Its"} public page stays up.`;
  // One whose file was opened again since is published still, but has no Publish….
  return ` ${stays}${up.every(canPublish) ? ` To take ${up.length > 1 ? "one" : "it"} down, choose Publish… in its menu on Home before you remove it.` : ""}`;
}

const localIds = (files: LiveFile[]) => files.filter((f) => f.kind === "local").map((f) => f.id).sort();

/**
 * Removes an app (Apps → Remove): its files on this device, their data and its code. LiveWorkers stay on their hosts.
 * `asked`: the install it was asked for; the app installed again since, at any moment of this, stays (apps/records/model.ts replaced).
 * `confirmed`: the files on this device the confirm counted (removeAppConfirm's `local`); when there are others now
 * (a file made in another window), nothing is removed, so the person is asked again. Fewer is no reason to stop: a
 * removal that was cut short and goes on finds the ones it deleted gone. `begunBefore`: an earlier try, cut short, may have
 * erased some of the data already.
 */
export async function removeAppWithFiles(appId: string, erase: Eraser, asked: { install: string | undefined; swept?: true }, confirmed?: string[], begunBefore = false): Promise<void> {
  const app = (await listApps()).find((a) => a.id === appId);
  if (app && !sameInstall(app, asked)) throw replaced(app.name);
  if (confirmed && localIds(await liveFilesOf(appId)).some((id) => !confirmed.includes(id))) {
    throw Object.assign(new Error(`${app?.name ?? "The app"}'s files on this device changed since you were asked. ${begunBefore ? "Some of its data may already be gone" : "Nothing was removed"}; remove it again to see what goes.`), { code: "files-changed", unfinished: begunBefore });
  }
  // Everything a removal reads comes before the first thing that can't be undone: one that can't finish doesn't start.
  let begun = begunBefore;
  try {
    const keys = app ? await keysOf(app) : [];
    // Its data, where its frames ran. Then its files' rows, its record and its keys, together.
    if (app) await erase(app);
    begun = true;
    await removeApp(appId, asked, keys);
  } catch (e) {
    const { code, begun: erasing } = (e as { code?: unknown; begun?: unknown } | null) ?? {};
    begun ||= erasing === true;
    if (code === "replaced" && !begun) throw e;
    const name = app?.name ?? "the app";
    const why = e instanceof Error ? e.message : String(e);
    // The error's code goes with it: a timeout or the sandbox's refusal (erase.ts eraseOrigin).
    throw Object.assign(new Error(begun ? `Couldn't finish removing ${name}. Some of its data on this device may already be gone. Remove it again to finish. ${why}` : `Couldn't delete ${name}'s data on this device, so it wasn't removed: ${why}`, { cause: e }), {
      code: typeof code === "string" ? code : "erase",
      unfinished: begun,
    });
  }
  invalidateLiveFilesCache();
  notifyLiveFilesChanged();
}

/** Remove from Files: the LiveWorker stays on its host for its owner and members; this device stops showing it. */
export async function hideLiveWorker(liveWorker: string, erase: Eraser): Promise<void> {
  const s = await store("readwrite", META);
  const list = ((await req(s.get(HOME_HIDDEN))) as string[] | undefined) ?? [];
  await committed(s.put([...new Set([...list, liveWorker])], HOME_HIDDEN));
  await deleteLiveWorkerLiveFiles(liveWorker, erase);
}

/** The LiveWorkers that went from this page's lists, each by the one way there is (below): a list from before doesn't bring one back. */
const went = new Set<string>();
export const wentFromHere = (liveWorker: string | undefined): boolean => liveWorker !== undefined && went.has(liveWorker);

/** Deletes this device's live files of a LiveWorker (it was deleted on its host, left, or removed from Files). */
export async function deleteLiveWorkerLiveFiles(liveWorker: string, erase: Eraser): Promise<void> {
  went.add(liveWorker);
  for (const g of await listLiveFiles()) if (g.actor === liveWorker) await deleteLiveFile(g.id, erase);
  setPinned(liveWorker, false);
  notifyLiveFilesChanged();
}
