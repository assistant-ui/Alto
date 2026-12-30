// Files to commit from a .zip, a picked folder or picked files. A zip's single
// top folder (what zipping a project folder gives) is dropped, and so is a
// picked folder's own name when it is the project itself. So is anything git
// would refuse or that isn't the project: .git/, __MACOSX/, .DS_Store.
import { unzipSync } from "fflate";
import { zipName } from "alto-ui/zip-name";
import { keptForm } from "../../../packages/protocol/src/file-names";
import { cleanPath } from "../shared/git";

/** What one import may unpack. */
const MAX_IMPORT_BYTES = 100 * 1024 * 1024;

const skip = (path: string) => /(^|\/)(\.git|__MACOSX)(\/|$)|(^|\/)\.DS_Store$/i.test(path);

/** `files` without their shared top folder, if they all have one. */
function dropTop(files: Map<string, Uint8Array>): Map<string, Uint8Array> {
  const tops = new Set([...files.keys()].map((p) => (p.includes("/") ? p.slice(0, p.indexOf("/")) : "")));
  const [top] = tops;
  if (tops.size !== 1 || !top) return files;
  return new Map([...files].map(([p, d]) => [p.slice(top.length + 1), d]));
}

function collect(entries: Iterable<[string, Uint8Array]>, keepTop = false): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  for (const [raw, data] of entries) {
    if (skip(raw.replace(/\\/g, "/"))) continue;
    const path = cleanPath(raw);
    if (path) out.set(path, data);
  }
  // Names composed, as Alto keeps them: a Mac hands them out decomposed. With both forms of one path, each file stays as it came.
  const files = keepTop ? out : dropTop(out);
  const composed = new Map([...files].map(([p, d]) => [keptForm(p), d]));
  return composed.size === files.size ? composed : files;
}

export function filesFromZip(bytes: Uint8Array): Map<string, Uint8Array> {
  let total = 0;
  const unzipped = unzipSync(bytes, {
    filenameDecoder: zipName,
    filter: (f) => {
      if (f.name.endsWith("/") || skip(f.name)) return false;
      total += f.originalSize;
      if (total > MAX_IMPORT_BYTES) throw new Error("That zip unpacks to over 100 MB.");
      return true;
    },
  });
  return collect(Object.entries(unzipped));
}

/**
 * Files from <input webkitdirectory> or a multi-file pick, each at its path
 * in the picked folder. `keepTop`: keep that folder's own name (a folder
 * uploaded into the repository, not the project itself).
 */
export async function filesFromPick(files: File[], { keepTop = false } = {}): Promise<Map<string, Uint8Array>> {
  const kept = files.filter((f) => !skip(f.webkitRelativePath || f.name));
  if (kept.reduce((n, f) => n + f.size, 0) > MAX_IMPORT_BYTES) throw new Error("Those files add up to over 100 MB.");
  const read = await Promise.all(kept.map(async (f) => [f.webkitRelativePath || f.name, new Uint8Array(await f.arrayBuffer())] as [string, Uint8Array]));
  return collect(read, keepTop);
}

/** A repository name from what was imported: "project.zip" → "project". */
export const nameFrom = (fileName: string) => fileName.replace(/\.(zip|bundle)$/i, "").trim().slice(0, 80);
