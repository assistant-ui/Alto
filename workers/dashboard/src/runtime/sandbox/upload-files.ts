// Upload in Library: a file from the person's computer becomes a file of the app that has its kind. Markdown takes a .md,
// Preview keeps anything else as it is, byte for byte, and shows pictures, PDFs, video, audio, tables and text. The app
// is added when it isn't here yet: always one of those two, so Library names no app. The file is made as a draft and saved
// under its name once all of it is there, so one that stops halfway never shows up in the person's files.
import { tryAgain } from "alto-ui/ask-again";
import { copyOf } from "../../../app-moves";
import { getApp, listApps } from "../../apps/records/store";
import type { InstalledApp } from "../../apps/records/model";
import { backendApp } from "../backend/app";
import { liveWorkerCall, liveWorkerRequest, newLiveWorker } from "../live-workers/files";
import { loadCatalog, loadUnpublished, storeApp } from "../../apps/catalog/catalog";
import { CloudError } from "../../platform/cloud/request";
import { addedByPerson } from "../permissions/first-open";
import { classesOf } from "../../files/picker/picker";
import { newOnce } from "../../files/move-to-host";
import { CLOUD } from "../../../../../packages/protocol/src/live-workers";
import { driveChange, dropCloudTreeCache } from "../../files/listing/cloud-cache";
import { notifyLiveFilesChanged } from "../../files/livefile/records";
import { discardByDid } from "../live-workers/calls";
import { holdPage } from "../../shell/tabs/work";
import type { UploadAsk } from "./upload-ask";
import { keptForm, wholeCharacters } from "../../../../../packages/protocol/src/file-names";

const MARKDOWN = { did: "did:web:alto-os.com:apps:markdown", name: "Markdown" };
const PREVIEW = { did: "did:web:alto-os.com:apps:preview", name: "Preview" };
/** The most Markdown's document holds: a longer one is kept as it is, in Preview. */
const MARKDOWN_BYTES = 900 * 1024;
/** The most a call's JSON takes: a request is at most 1 MB, and a little of it is the call's own. */
const JSON_BYTES = 1024 * 1024 - 1024;
/** Preview's parts and the most it holds. */
const PART = 1024 * 1024;
const PREVIEW_BYTES = 500 * PART;
const AT_ONCE = 4;
/** How long the page is held on after a file: Library sends several one after another, and asks for the next only then. */
const NEXT_MS = 2000;
/** The longest name a file has. A longer one loses its start, not its extension. */
const MAX_NAME = 120;

/** A call to the file being filled: a method of its LiveWorker, or bytes put at a path. Throws the host's refusal. */
export interface Filling {
  call(method: string, ...args: unknown[]): Promise<unknown>;
  put(path: string, bytes: ArrayBuffer): Promise<void>;
}

/** What `file` becomes: its app, the name it goes by there, and how what is in it gets there. */
export async function filling(file: File): Promise<{ app: { did: string; name: string }; name: string; fill(to: Filling, onShare: (share: number) => void, signal: AbortSignal): Promise<void> }> {
  // A Mac hands out a file's name decomposed: it goes by the form Alto keeps names in, in its app as in its folder.
  const name = wholeCharacters(keptForm(file.name).replace(/[/\\\p{Cc}]/gu, "-").trim().slice(-MAX_NAME)).trim() || "Untitled";
  if (/.\.(md|markdown)$/i.test(name) && file.size <= MARKDOWN_BYTES) {
    const text = await textOf(file);
    if (text !== undefined) return { app: MARKDOWN, name: name.replace(/\.[^.]+$/, ""), fill: (to) => write(to, text) };
  }
  if (!file.size) throw new CloudError("empty", `${name} is empty.`);
  if (file.size > PREVIEW_BYTES) throw new CloudError("too-big", `${name} is too large. A file is at most ${PREVIEW_BYTES / PART} MB.`);
  // Read once before anything is made: a folder, or a file that is gone, can't be.
  await file.slice(0, 1).arrayBuffer().catch(() => {
    throw new CloudError("unreadable", `${name} can't be read. A folder can't be uploaded, only the files in it.`);
  });
  return { app: PREVIEW, name, fill: (to, onShare, signal) => sendParts(to, name, file, onShare, signal) };
}

/** Its text; undefined when it isn't UTF-8. */
const textOf = async (file: File): Promise<string | undefined> => {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
};

/** The text of a new document. One whose JSON is over what a request takes goes as a body of its own, which a Markdown from before Dec 28, 2026 doesn't know. */
async function write(to: Filling, text: string): Promise<void> {
  if (new TextEncoder().encode(JSON.stringify(text)).length < JSON_BYTES) return void (await to.call("write", text, 0));
  await to.put("/text?rev=0", new TextEncoder().encode(text).buffer as ArrayBuffer).catch((e: unknown) => {
    throw e instanceof CloudError && e.details.status === 501 ? new CloudError("old-app", "This file is too big for the Markdown on this device. Update Markdown, then upload it again.") : e;
  });
}

async function sendParts(to: Filling, name: string, file: File, onShare: (share: number) => void, signal: AbortSignal): Promise<void> {
  const id = crypto.randomUUID();
  await to.call("begin", id, name, file.type, file.size);
  const parts = Math.ceil(file.size / PART);
  let next = 0;
  let sent = 0;
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, parts) }, async () => {
      while (next < parts) {
        signal.throwIfAborted();
        const n = next++;
        const part = await file.slice(n * PART, (n + 1) * PART).arrayBuffer();
        await to.put(`/parts/${id}/${n}`, part);
        onShare((sent += part.byteLength) / file.size);
      }
    }),
  );
  await to.call("finish", id);
}

/** Once more, a few times and for as long as there is no network, after a failure that no server decided. */
const again = <T,>(work: () => Promise<T>, signal: AbortSignal): Promise<T> => tryAgain(work, (e) => e instanceof CloudError && !!e.answered, signal);
/** How long half a file is tried to be deleted: the person waits for it. */
const DISCARD_MS = 15_000;

/** The app, added first when it isn't here. */
async function appHere({ did, name }: { did: string; name: string }): Promise<InstalledApp> {
  const here = copyOf(await listApps(), did);
  if (here) return (await getApp(here.id))!;
  // The repository's own list has apps with no build yet.
  const listed = (await loadCatalog()).find((a) => a.id === did) ?? (await loadUnpublished().catch(() => [])).find((a) => a.id === did && a.latest);
  if (!listed) throw new CloudError("no-app", `Files like this open in ${name}, which isn't out yet.`);
  const added = await storeApp(listed);
  await addedByPerson(added.id);
  return (await getApp(added.id))!;
}

const going = new Map<string, { share: number; stop: AbortController }>();
/** How much of one is there, 0 to 1. */
export const uploadShare = (id: string): { share: number } => ({ share: going.get(id)?.share ?? 0 });
export const stopUpload = (id: string): void => going.get(id)?.stop.abort();

/** Makes the file, and answers its key in alto.files.all(). */
export async function uploadFile({ upload, file, host, folder }: UploadAsk): Promise<{ key: string }> {
  const stop = new AbortController();
  const now = { share: 0, stop };
  going.set(upload, now);
  const letGo = holdPage();
  try {
    const { app: of, name, fill } = await filling(file);
    const app = await appHere(of);
    stop.signal.throwIfAborted();
    const backend = backendApp(app);
    // Only the cloud has drafts and folders.
    const inCloud = host === CLOUD;
    /** What `e` is told as: it isn't uploaded, whatever became of the call whose answer was lost. */
    const notUp = (e: unknown) => (stop.signal.aborted ? new CloudError("cancelled", "Stopped.") : e instanceof CloudError && e.lost ? new CloudError("unreachable", `${name} wasn't uploaded. Try again.`) : e);
    // Asked again under the same id, the cloud answers with the draft it made. Another host would make a second file.
    const once = inCloud ? await newOnce() : undefined;
    const make = () => newLiveWorker(backend, classesOf(app)[0]!, { host, title: name, ...(inCloud && { draft: true, once }) });
    const { id } = await (inCloud ? again(make, stop.signal) : make()).catch((e: unknown) => {
      throw notUp(e);
    });
    try {
      // Sent again, each does nothing twice: begin, a part and finish name the upload, and a text is written over revision 0.
      const to: Filling = {
        call: (method, ...args) => again(() => liveWorkerRequest(backend, id, "_rpc", { json: { method, args } }, stop.signal), stop.signal).then((out) => (out as { result?: unknown }).result),
        put: (path, bytes) => again(() => liveWorkerRequest(backend, id, path.slice(1), { bytes }, stop.signal), stop.signal).then(() => {}),
      };
      await fill(to, (share) => (now.share = share), stop.signal);
      stop.signal.throwIfAborted();
      if (inCloud) await save(app.bundleId, id, name, folder, stop.signal);
    } catch (e) {
      // Half a file is nobody's: it goes for good, where it can.
      try {
        await again<unknown>(() => (inCloud ? discardByDid(app.bundleId, id) : liveWorkerCall(backend, id, "_delete", { title: name })), AbortSignal.timeout(DISCARD_MS));
      } catch (left) {
        // Gone already, by a try whose answer was lost.
        if (!(left instanceof CloudError && left.code === "no-actor")) throw new CloudError("left-behind", `${name} wasn't uploaded, but the part that was sent couldn't be deleted. Look for it in Library or in Trash, and delete it there.`);
      }
      throw notUp(e);
    }
    // In the cloud, its save said so (driveChange).
    if (!inCloud) notifyLiveFilesChanged();
    return { key: id };
  } finally {
    going.delete(upload);
    setTimeout(letGo, NEXT_MS);
    dropCloudTreeCache();
  }
}

/** Into its folder under its name, or the first free one after it, with the number before the extension: photo (2).png. */
async function save(did: string, id: string, name: string, folder: string, signal: AbortSignal): Promise<void> {
  const [, base, ext] = /^(.+?)(\.[^.]+)?$/.exec(name)!;
  for (let n = 1; ; n++) {
    try {
      await again(() => driveChange({ op: "save", app: did, id, name: n === 1 ? name : `${base} (${n})${ext ?? ""}`.slice(-MAX_NAME), folder }), signal);
      return;
    } catch (e) {
      // By a try of this upload's whose answer was lost: nobody else has the draft.
      if (e instanceof CloudError && e.code === "saved") return;
      if (!(e instanceof CloudError && e.code === "name-taken") || n === 50) throw e;
    }
  }
}
