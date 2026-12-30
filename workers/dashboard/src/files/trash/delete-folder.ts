// A folder's Delete, from the sidebar and from Library: an empty one just goes. One that isn't asks first, with the files in it and
// in its folders: the ticked ones go to Trash with it, and the others move to where the folder was.
// Put back from Trash, a file brings its folder back.
import { byName } from "alto-ui/files";
import { CLOUD } from "../../../../../packages/protocol/src/live-workers";
import { sayWhile } from "../../shell/panels/say";
import { CloudError } from "../../platform/cloud/request";
import { driveChange, dropCloudTreeCache } from "../listing/cloud-cache";
import { loadFileTree } from "../listing/tree";
import { filesUnread } from "../listing/unread";
import { notifyLiveFilesChanged } from "../livefile/records";
import { deleteFile } from "./actions";
import { folderAsk, type DeletePrompt } from "./delete-question";

export type AskFolder = (question: Pick<DeletePrompt, "title" | "text" | "action" | "files">) => Promise<string[] | undefined>;

/** What is in a folder. Read afresh, and whole: what the question doesn't show is not deleted. */
async function contentsOf(id: string) {
  dropCloudTreeCache();
  const tree = await loadFileTree([]);
  if (tree.states.has(CLOUD)) throw filesUnread();
  const own = tree.folders.filter((d) => d.host === CLOUD);
  const folder = own.find((d) => d.id === id);
  if (!folder) throw new CloudError("no-folder", "That folder is gone.");
  // It and the folders in it, each before the ones in it.
  const going = [folder];
  for (const d of going) going.push(...own.filter((x) => x.parent === d.id));
  const inside = new Map(going.map((d) => [d.id, d]));
  const files = tree.files.filter((f) => f.host === CLOUD && f.liveWorker && f.folder && inside.has(f.folder)).sort((a, b) => byName(a.title, b.title));
  return { folder, going, inside, files, own };
}

export async function deleteFolder(id: string, ask: AskFolder, erase: Parameters<typeof deleteFile>[1]): Promise<void> {
  // Its host says whether it is empty: that needs no app's store to answer.
  try {
    await driveChange({ op: "rmdir", id });
    return notifyLiveFilesChanged();
  } catch (e) {
    if (!(e instanceof CloudError && e.code === "not-empty")) throw e;
  }
  const { folder, going, inside, files, own } = await contentsOf(id);
  const gone = async () => {
    await driveChange({ op: "rmdir", id, all: true });
    notifyLiveFilesChanged();
  };
  if (!files.length && going.length === 1) return gone();

  const up = own.find((d) => d.id === folder.parent);
  const ticked = await ask(
    folderAsk(
      folder.name,
      files.map((f) => ({ key: f.key, title: f.title, app: f.app, ...(f.folder !== id ? { inside: inside.get(f.folder!)!.name } : {}) })),
      going.length - 1,
      up ? up.name : "the top of your files",
    ),
  );
  if (!ticked) throw new CloudError("cancelled", "Nothing was deleted.");
  const stop = new AbortController();
  const stopped = () => {
    if (stop.signal.aborted) throw new CloudError("cancelled", `Stopped. ${folder.name} is still there.`);
  };
  const over = sayWhile(`Deleting ${folder.name}…`, () => stop.abort());
  try {
    // Those it has now: one moved out while the question was up stays where it is, and with one the question didn't show, all do.
    const left = (await contentsOf(id)).files;
    if (left.some((f) => !files.some((x) => x.key === f.key))) throw new CloudError("changed", `${folder.name} changed since its files were listed. Nothing was deleted.`);
    // What stays first: if one can't move, nothing is deleted. A draft isn't in the folder until it is saved.
    for (const f of left) {
      if (ticked.includes(f.key) || f.draft) continue;
      stopped();
      await driveChange({ op: "move", app: f.app.bundleId, id: f.liveWorker, folder: folder.parent });
    }
    const still: string[] = [];
    for (const f of left) {
      if (!ticked.includes(f.key)) continue;
      stopped();
      await deleteFile(f, erase).catch(() => still.push(f.title));
    }
    if (still.length) throw new CloudError("failed", `Still there: ${still.join(", ")}. ${folder.name} stays with ${still.length === 1 ? "it" : "them"}.`);
    stopped();
    await gone();
  } finally {
    over();
    dropCloudTreeCache();
    notifyLiveFilesChanged();
  }
}
