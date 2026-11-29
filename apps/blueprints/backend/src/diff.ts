// Blueprints' line diffs, on the `diff` package: a change written against an older version merged onto the one there is
// now (merge3), and the unified diff every change is shown as (the page's diff viewer, the CLI). Pure: no platform, no DOM.
import { createPatch, diffArrays, OMIT_HEADERS } from "diff";

/** A text's lines (a last empty line after the final newline doesn't count). */
export const linesOf = (text: string): string[] => {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines;
};

/** The lines a and b keep in common, as a's line number → b's. */
function kept(a: string[], b: string[]): Map<number, number> {
  const out = new Map<number, number>();
  let i = 0;
  let j = 0;
  for (const part of diffArrays(a, b)) {
    const n = part.value.length;
    if (part.added) j += n;
    else if (part.removed) i += n;
    else for (let k = 0; k < n; k++) out.set(i++, j++);
  }
  return out;
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * `theirs` (a change written against `base`) applied to `ours` (the version there is now), line by line: each stretch
 * between lines all three keep takes the side that changed it; both changing it alike is fine. Null when both changed
 * the same stretch differently: a conflict, which the author resolves by rewriting against the version there is now.
 */
export function merge3(base: string, ours: string, theirs: string): string | null {
  const b = linesOf(base);
  const o = linesOf(ours);
  const t = linesOf(theirs);
  const toOurs = kept(b, o);
  const toTheirs = kept(b, t);
  const out: string[] = [];
  let ib = 0;
  let io = 0;
  let it = 0;
  for (let i = 0; i <= b.length; i++) {
    const end = i === b.length;
    if (!end && !(toOurs.has(i) && toTheirs.has(i))) continue;
    const jo = end ? o.length : toOurs.get(i)!;
    const jt = end ? t.length : toTheirs.get(i)!;
    const cb = b.slice(ib, i);
    const co = o.slice(io, jo);
    const ct = t.slice(it, jt);
    if (same(co, cb)) out.push(...ct);
    else if (same(ct, cb) || same(co, ct)) out.push(...co);
    else return null;
    if (!end) out.push(b[i]!);
    ib = i + 1;
    io = jo + 1;
    it = jt + 1;
  }
  return out.length ? `${out.join("\n")}\n` : "";
}

/** A unified diff of a to b, its hunks with `context` lines around each change and no file header ("" for none). */
export function unified(a: string, b: string, context = 3): string {
  const patch = createPatch("", a, b, undefined, undefined, { context, headerOptions: OMIT_HEADERS });
  return patch.trim() ? patch : "";
}
