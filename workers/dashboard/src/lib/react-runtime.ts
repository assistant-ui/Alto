import { type KeptSource, type RangeHead } from "./swbn/range";
import { hex, sha256 } from "./swbn/digest";

// Only look up our own build's file. No app chooses a shell URL or puts bytes in the shell cache.
const runtime = import.meta.env?.APPOS_REACT as { path: string; sha256: string; length: number } | undefined;

async function readReact(cacheOnly: boolean) {
  if (!runtime) return;
  // Before the first worker takes control, only the HTTP cache has the module preload.
  const res = cacheOnly && navigator.serviceWorker?.controller
    ? await caches.match(runtime.path, { ignoreVary: true })
    : await fetch(runtime.path, { cache: cacheOnly ? "only-if-cached" : "force-cache", mode: "same-origin" });
  if (res?.status !== 200) return;
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length === runtime.length && hex(await sha256(bytes)) === runtime.sha256) return bytes;
}

/** The new-project template copies the verified source into the project's own files. */
export async function reactSource() {
  const bytes = await readReact(false);
  if (!bytes) throw new Error("Couldn't load React for this project. Reload appOS and try again.");
  return new TextDecoder().decode(bytes);
}

/** Supply the exact bytes the signed file list names. The sandbox checks them again. */
export async function supplyReact(head: RangeHead, source: KeptSource) {
  if (!runtime) return;
  const entry = head.list.files.get(runtime.path);
  if (!entry || entry.status !== 200 || entry.length !== runtime.length || hex(entry.sha256) !== runtime.sha256) return;
  const start = head.block.length + entry.offset;
  const end = entry.offset + entry.length;
  // Only skip a suffix. A gap in the middle would force another round trip.
  const limit = head.list.startupEnd ?? Infinity;
  if (start < source.size || end > limit) return;
  for (const file of head.list.files.values()) {
    if (file.offset >= end && file.offset < limit) return;
  }
  const bytes = await readReact(true).catch(() => undefined);
  if (bytes) source.keep({ start, bytes });
}
