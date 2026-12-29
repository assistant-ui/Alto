// A commit's changed file as its open box shows it (main.tsx's FileDiff): its two texts read and diffed, or a sentence
// saying why they aren't.
import { CloudError } from "@alto-os/sdk";
import { lineDiff, type DiffLine } from "alto-ui/diff";
import { asText } from "../shared/content";
import { isSubmodule, type FileChange } from "../shared/git";

/**
 * A file's change in a commit: its lines (lineDiff), or why it shows none. `read` fetches a blob. A file changesIn
 * already found too large to diff (tooLarge), binary, or a submodule isn't fetched at all: its blobs would only be
 * thrown away.
 */
export async function fileDiff(f: FileChange, read: (oid: string) => Promise<Uint8Array>): Promise<DiffLine[] | string> {
  if (f.tooLarge) return "Too large to show here.";
  if (f.binary) return "A binary file.";
  if (isSubmodule(f)) return "A submodule.";
  // A file past what the server makes whole (a push may bring one) is too large to show, not a page that fails.
  let tooBig = false;
  const readSide = (oid?: string) =>
    oid
      ? read(oid).catch((e: unknown) => {
          if (!(e instanceof CloudError && e.code === "too-big")) throw e;
          tooBig = true;
          return new Uint8Array();
        })
      : Promise.resolve(new Uint8Array());
  const [a, b] = await Promise.all([readSide(f.before), readSide(f.after)]);
  if (tooBig) return "Too large to show here.";
  const ta = asText(a);
  const tb = asText(b);
  if (ta === undefined || tb === undefined) return "A binary file.";
  const lines = lineDiff(ta, tb);
  if (!lines) return "Too large to show here.";
  if (!lines.length) {
    if (!f.before || !f.after) return "An empty file.";
    // Different bytes that read as the same text: a byte order mark.
    if (f.before !== f.after) return "Only a byte order mark changed.";
    return "Only the file mode changed.";
  }
  return lines;
}
