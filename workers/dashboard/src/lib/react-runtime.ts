import { hex, sha256 } from "../../../../packages/app-bundle/src/swbn/digest";

// Only look up our own build's file. No app chooses a shell URL or puts bytes in the shell cache.
const runtime = import.meta.env?.ALTO_REACT as { path: string; sha256: string; length: number } | undefined;

async function readReact() {
  if (!runtime) return;
  const res = await fetch(runtime.path, { cache: "force-cache", mode: "same-origin" });
  if (res?.status !== 200) return;
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length === runtime.length && hex(await sha256(bytes)) === runtime.sha256) return bytes;
}

/** The new-project template copies the verified source into the project's own files. */
export async function reactSource() {
  const bytes = await readReact();
  if (!bytes) throw new Error("Couldn't load React for this project. Reload Alto and try again.");
  return new TextDecoder().decode(bytes);
}
