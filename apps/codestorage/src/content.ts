// What a file's bytes are to a person: text or not, how big, and how two
// versions differ, line by line.
import { structuredPatch } from "diff";

/** Text git would show: valid UTF-8 with no NUL in its first 8 KB. */
export function asText(bytes: Uint8Array): string | undefined {
  if (bytes.subarray(0, 8000).includes(0)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const IMAGES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", ico: "image/x-icon" };

/** An image type to preview the file as, by its extension. */
export const imageType = (path: string) => IMAGES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()];

export interface DiffLine {
  kind: "hunk" | "add" | "del" | "same";
  text: string;
  old?: number;
  new?: number;
}

/** A unified diff of two texts, three lines of context. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const out: DiffLine[] = [];
  for (const h of structuredPatch("a", "b", before, after, "", "", { context: 3 }).hunks) {
    out.push({ kind: "hunk", text: `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@` });
    let o = h.oldStart;
    let n = h.newStart;
    for (const line of h.lines) {
      const text = line.slice(1);
      if (line[0] === "+") out.push({ kind: "add", text, new: n++ });
      else if (line[0] === "-") out.push({ kind: "del", text, old: o++ });
      else if (line[0] === " ") out.push({ kind: "same", text, old: o++, new: n++ });
    }
  }
  return out;
}

/** "3m", "5h", "2d", or the date. */
export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 30 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
