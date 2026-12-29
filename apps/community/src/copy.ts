// The community as a file on the person's computer (backend/src/copy.ts): downloading its copy, and bringing one in.
import type { LiveWorker } from "@alto-os/sdk";
import { fileName } from "../shared/community";
import { FORMAT, LISTS, PARTS_CHARS, type CopyPart } from "../shared/copy-format";
import type { Send } from "./main";

export async function downloadCopy(worker: LiveWorker, name: string): Promise<void> {
  const res = await worker.fetch("/copy");
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? "The copy didn't download. Try again.");
  const copy = await res.blob().catch(() => Promise.reject(new Error("The copy didn't download. Try again.")));
  const url = URL.createObjectURL(copy);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${fileName(name)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The most of a copy sent at once, in characters, well under what one request carries. */
const PART_CHARS = 200_000;

/** Brings the copy in `file` into this new community: part by part, and the community takes them all at the end, or none. */
export async function importCopy(send: Send, file: File): Promise<void> {
  if (file.size > PARTS_CHARS * 4) throw new Error("That file is too large to be a copy of a community.");
  let copy: Record<string, unknown> | undefined;
  try {
    copy = JSON.parse(await file.text()) as Record<string, unknown>;
  } catch {}
  if (copy?.format !== FORMAT) throw new Error("That file isn't a copy of a community. Pick one that Download a copy made.");
  if (copy.version !== 1) throw new Error("That copy was made by a newer Community. Update this one first.");
  const id = crypto.randomUUID();
  let at = 0;
  const part = (p: CopyPart) => send.importPart(id, at++, p);
  await part({ of: "community", items: [copy.community] });
  for (const of of LISTS) {
    const all = Array.isArray(copy[of]) ? (copy[of] as unknown[]) : [];
    for (let from = 0; from < all.length; ) {
      let to = from;
      for (let size = 0; to < all.length && (to === from || size < PART_CHARS); to++) size += JSON.stringify(all[to]).length;
      await part({ of, items: all.slice(from, to) });
      from = to;
    }
  }
  await send.importDone(id, at);
}
