// A file to try an app on, for an app whose files are in the cloud alone (embedShell's TRY): a new, empty
// draft in the Alto cloud, deleted for good when its sandbox closes. A page that goes without closing it (a crash, a
// closed window) leaves it on this browser's list, and Alto deletes it when it next starts here.
//
// Deleting for good can't be undone, so only what is surely nobody's goes: a file this browser made for this, still a
// draft under the name it was made with, open in no window. One the person saved or named is theirs, and stays.
import type { InstalledApp } from "../../apps/records/model";
import { backendApp } from "../../runtime/backend/app";
import { newLiveWorker } from "../../runtime/live-workers/files";
import { dropCloudTreeCache } from "../listing/cloud-cache";
import { cloudFile } from "../listing/cloud-tree";
import { CloudError } from "../../platform/cloud/request";
import { loadAccount } from "../../account/session";
import type { LiveFile } from "../livefile/records";
import { cloudSignIn } from "../../runtime/live-workers/hosts";
import { CLOUD } from "../../../../../packages/protocol/src/live-workers";
import { classesOf, sandboxed, type Tried } from "../picker/picker";
import { mayListFiles } from "../../apps/catalog/public-apps";
import { dropTryFile, noteTryFile, tryFiles, type TryFile } from "./try-list";
import { discardByDid } from "../../runtime/live-workers/calls";

const TITLE = "Sandbox";
/** Held by the window a file is open in: a lock goes with its page, however that ends. */
const lockOf = (id: string) => `alto:try-file:${id}`;
/** With no locks, a file this old is open nowhere. */
const DAY_MS = 86_400_000;
/** A file that couldn't be deleted in this long is hidden no more. */
const HIDDEN_MS = 7 * DAY_MS;

/** Whether the app is tried on a file in the cloud. Not one whose files are servers (alto.placement): others reach those by their address. */
export const triedInCloud = (app: Tried): boolean => !app.remote && !mayListFiles(app.bundleId) && !sandboxed(app) && app.placement !== "server" && classesOf(app).length > 0;

/** Deletes `file` for good, when it is surely nobody's (above). It stays on the list while that can't be told. */
async function remove(file: TryFile): Promise<void> {
  const account = await loadAccount();
  if (account.status !== "signed-in" || account.user.id !== file.user) return;
  // Read afresh: it may have been saved a moment ago, here or elsewhere.
  dropCloudTreeCache();
  const there = await cloudFile(file.user, file.id);
  if (there?.draft && there.title === TITLE) {
    await discardByDid(file.did, file.id).catch((e: unknown) => {
      if (!(e instanceof CloudError && e.code === "no-actor")) throw e;
    });
  }
  dropTryFile(file.id);
  dropCloudTreeCache();
}

/** Deletes the files whose windows are gone. */
export async function sweepTryFiles(): Promise<void> {
  for (const file of tryFiles()) {
    const old = Date.now() - file.at;
    const go = () =>
      remove(file).catch(() => {
        if (old > HIDDEN_MS) dropTryFile(file.id);
      });
    if (navigator.locks) await navigator.locks.request(lockOf(file.id), { ifAvailable: true }, (lock) => (lock ? go() : undefined));
    else if (old > DAY_MS) await go();
  }
}

/** A new file to try `app` on, and what ends it. Throws the cloud's refusal. */
export async function newTryFile(app: InstalledApp): Promise<{ file: LiveFile; end(): void }> {
  const account = await loadAccount();
  if (account.status !== "signed-in") throw new CloudError("signed-out", `${cloudSignIn()} to try ${app.name}.`);
  const backend = backendApp(app);
  const { id } = await newLiveWorker(backend, classesOf(app)[0], { host: CLOUD, draft: true, title: TITLE });
  const made: TryFile = { id, did: backend.did, user: account.user.id, at: Date.now() };
  noteTryFile(made);
  dropCloudTreeCache();
  let release = () => {};
  const open = new Promise<void>((done) => (release = done));
  const held = navigator.locks?.request(lockOf(id), () => open).catch(() => {});
  return {
    file: { id: crypto.randomUUID(), tried: true, app: app.id, did: app.bundleId, kind: "cloud", actor: id, title: TITLE, from: "new", createdAt: made.at },
    end() {
      release();
      // Offline, say: it is deleted when Alto next starts here.
      void Promise.resolve(held).then(() => remove(made)).catch(() => {});
    },
  };
}
