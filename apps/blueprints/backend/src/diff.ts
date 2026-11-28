// Blueprints' diffs, shared by the LiveWorker (merging an acknowledged change into a newer version, the CLI's unified
// diff) and the page (a change shown inline in the blueprint it changes). Pure: no platform, no DOM.
//
//   lines   merge3 (a change written against an older version, applied to the one there is now) and unified (the CLI)
//   blocks  what the page diffs: a heading, a paragraph, a list item, a code block. A block that changed shows its
//           words changed (wordDiff); one that came or went shows whole.

/** Past this many cells (lines × lines) a diff stops looking for matches in the middle and calls it all changed. */
const MAX_CELLS = 4_000_000;

/** Pairs [i, j] with a[i] === b[j] of a longest common subsequence, in order. */
export function lcs<T>(a: readonly T[], b: readonly T[]): [number, number][] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const pairs: [number, number][] = [];
  for (let i = 0; i < start; i++) pairs.push([i, i]);
  const n = endA - start;
  const m = endB - start;
  if (n > 0 && m > 0 && n * m <= MAX_CELLS) {
    const w = m + 1;
    const L = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--) L[i * w + j] = a[start + i] === b[start + j] ? L[(i + 1) * w + j + 1]! + 1 : Math.max(L[(i + 1) * w + j]!, L[i * w + j + 1]!);
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[start + i] === b[start + j]) {
        pairs.push([start + i, start + j]);
        i++;
        j++;
      } else if (L[(i + 1) * w + j]! >= L[i * w + j + 1]!) i++;
      else j++;
    }
  }
  for (let k = 0; k < a.length - endA; k++) pairs.push([endA + k, endB + k]);
  return pairs;
}

export type Op<T> = { op: "same"; a: T; b: T } | { op: "del"; a: T } | { op: "ins"; b: T };

/** a to b as an edit script: in each gap between matches, what went, then what came. */
export function diff<T>(a: readonly T[], b: readonly T[]): Op<T>[] {
  const out: Op<T>[] = [];
  let i = 0;
  let j = 0;
  for (const [pi, pj] of [...lcs(a, b), [a.length, b.length] as [number, number]]) {
    while (i < pi) out.push({ op: "del", a: a[i++]! });
    while (j < pj) out.push({ op: "ins", b: b[j++]! });
    if (pi < a.length) out.push({ op: "same", a: a[pi]!, b: b[pj]! });
    i = pi + 1;
    j = pj + 1;
  }
  return out;
}

/** A text's lines (a last empty line after the final newline doesn't count). */
export const linesOf = (text: string): string[] => {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines;
};

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * `theirs` (a change written against `base`) applied to `ours` (the version there is now), line by line: each stretch
 * between lines all three keep takes the side that changed it; both changing it alike is fine. Null when both changed
 * the same stretch differently: a conflict, which the proposer resolves by rewriting against the version there is now.
 */
export function merge3(base: string, ours: string, theirs: string): string | null {
  const b = linesOf(base);
  const o = linesOf(ours);
  const t = linesOf(theirs);
  const toOurs = new Map(lcs(b, o));
  const toTheirs = new Map(lcs(b, t));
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

/** A unified diff of a to b with `context` lines around each change (no file header): what the CLI prints. */
export function unified(a: string, b: string, context = 2): string {
  const ops = diff(linesOf(a), linesOf(b));
  const rows: { mark: " " | "-" | "+"; line: string; ai: number; bi: number }[] = [];
  let ai = 0;
  let bi = 0;
  for (const op of ops) {
    if (op.op === "same") rows.push({ mark: " ", line: op.a, ai: ++ai, bi: ++bi });
    else if (op.op === "del") rows.push({ mark: "-", line: op.a, ai: ++ai, bi });
    else rows.push({ mark: "+", line: op.b, ai, bi: ++bi });
  }
  const changed = rows.map((r, i) => (r.mark === " " ? -1 : i)).filter((i) => i >= 0);
  if (!changed.length) return "";
  const out: string[] = [];
  let k = 0;
  while (k < changed.length) {
    const from = Math.max(0, changed[k]! - context);
    let to = Math.min(rows.length - 1, changed[k]! + context);
    while (k + 1 < changed.length && changed[k + 1]! - context <= to + 1) to = Math.min(rows.length - 1, changed[++k]! + context);
    k++;
    const hunk = rows.slice(from, to + 1);
    const aStart = hunk.find((r) => r.mark !== "+")?.ai ?? rows[from]!.ai;
    const bStart = hunk.find((r) => r.mark !== "-")?.bi ?? rows[from]!.bi;
    const aLen = hunk.filter((r) => r.mark !== "+").length;
    const bLen = hunk.filter((r) => r.mark !== "-").length;
    out.push(`@@ -${aLen ? aStart : aStart}${aLen === 1 ? "" : `,${aLen}`} +${bLen ? bStart : bStart}${bLen === 1 ? "" : `,${bLen}`} @@`);
    for (const r of hunk) out.push(`${r.mark}${r.line}`);
  }
  return `${out.join("\n")}\n`;
}

/** Lines added and removed from a to b. */
export function counts(a: string, b: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const op of diff(linesOf(a), linesOf(b))) {
    if (op.op === "ins") added++;
    else if (op.op === "del") removed++;
  }
  return { added, removed };
}

const FENCE = /^\s*(```|~~~)/;
const ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+/;
const HEADING = /^#{1,6}\s/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;

/**
 * A Markdown text's blocks, as the page reads and diffs them: a heading, a paragraph, a list item (with the lines
 * that continue it), a code block, a quote, a rule. Blank lines only separate them.
 */
export function blocks(text: string): string[] {
  const lines = linesOf(text);
  const out: string[] = [];
  let cur: string[] = [];
  let kind: "para" | "item" | "quote" | undefined;
  const flush = () => {
    if (cur.length) out.push(cur.join("\n"));
    cur = [];
    kind = undefined;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FENCE.test(line)) {
      flush();
      const mark = FENCE.exec(line)![1]!;
      const code = [line];
      while (++i < lines.length) {
        code.push(lines[i]!);
        if (lines[i]!.trim().startsWith(mark)) break;
      }
      out.push(code.join("\n"));
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (HEADING.test(line) || RULE.test(line)) {
      flush();
      out.push(line);
      continue;
    }
    if (ITEM.test(line)) {
      flush();
      cur = [line];
      kind = "item";
      continue;
    }
    if (line.startsWith(">")) {
      if (kind !== "quote") flush();
      cur.push(line);
      kind = "quote";
      continue;
    }
    if (kind === "quote") flush();
    if (!kind) kind = "para";
    cur.push(line);
  }
  flush();
  return out;
}

/** What a block is, for pairing a changed one with its new text: a heading's level, a list item, a quote, code. */
export function blockKind(block: string): string {
  if (FENCE.test(block)) return "code";
  const h = /^(#{1,6})\s/.exec(block);
  if (h) return `h${h[1]!.length}`;
  if (RULE.test(block)) return "rule";
  const item = ITEM.exec(block);
  if (item) return `item${item[1]!.length}`;
  if (block.startsWith(">")) return "quote";
  return "para";
}

/** Words, spaces and punctuation, each its own token. */
export const tokens = (s: string): string[] => s.match(/\s+|[\p{L}\p{N}_'’-]+|[^\s\p{L}\p{N}_]/gu) ?? [];

/** Whether two blocks read as one changed block (its words diffed) rather than one gone and another come. */
export function alike(a: string, b: string): boolean {
  if (blockKind(a) !== blockKind(b)) return false;
  const wa = new Set(tokens(a.toLowerCase()).filter((t) => /[\p{L}\p{N}]/u.test(t)));
  const wb = tokens(b.toLowerCase()).filter((t) => /[\p{L}\p{N}]/u.test(t));
  if (!wa.size || !wb.length) return false;
  const shared = wb.filter((t) => wa.has(t)).length;
  return shared / Math.max(wa.size, wb.length) >= 0.35;
}

export type BlockChange = { op: "same"; text: string } | { op: "del"; text: string } | { op: "ins"; text: string } | { op: "change"; from: string; to: string };

/** a to b block by block, as the page shows it: a gone block beside a come one that reads like it is one changed block. */
export function blockDiff(a: string, b: string): BlockChange[] {
  const ops = diff(blocks(a), blocks(b));
  const out: BlockChange[] = [];
  for (let i = 0; i < ops.length; ) {
    const op = ops[i]!;
    if (op.op === "same") {
      out.push({ op: "same", text: op.a });
      i++;
      continue;
    }
    const dels: string[] = [];
    const ins: string[] = [];
    while (i < ops.length && ops[i]!.op !== "same") {
      const o = ops[i++]!;
      if (o.op === "del") dels.push(o.a);
      else if (o.op === "ins") ins.push(o.b);
    }
    // Pair each gone block with the next come one that reads like it; the rest show whole.
    let j = 0;
    for (const d of dels) {
      const k = ins.findIndex((x, n) => n >= j && alike(d, x));
      if (k < 0) {
        out.push({ op: "del", text: d });
        continue;
      }
      for (; j < k; j++) out.push({ op: "ins", text: ins[j]! });
      out.push({ op: "change", from: d, to: ins[k]! });
      j = k + 1;
    }
    for (; j < ins.length; j++) out.push({ op: "ins", text: ins[j]! });
  }
  return out;
}

export type WordRun = { op: "same" | "del" | "ins"; text: string };

/** A changed block's words: runs that stayed, went and came. */
export function wordDiff(a: string, b: string): WordRun[] {
  // Stretches that stayed, and changes (what went, what came) between them.
  const parts: ({ same: string } | { del: string; ins: string })[] = [];
  for (const op of diff(tokens(a), tokens(b))) {
    const last = parts[parts.length - 1];
    if (op.op === "same") {
      if (last && "same" in last) last.same += op.a;
      else parts.push({ same: op.a });
    } else {
      const change = last && "del" in last ? last : (parts[parts.push({ del: "", ins: "" }) - 1] as { del: string; ins: string });
      if (op.op === "del") change.del += op.a;
      else change.ins += op.b;
    }
  }
  // A space between two changes reads as part of one: "~~a b~~ x y", not "~~a~~ x ~~b~~ y".
  for (let i = parts.length - 2; i >= 1; i--) {
    const [before, mid, after] = [parts[i - 1]!, parts[i]!, parts[i + 1]!];
    if ("same" in mid && /^\s+$/.test(mid.same) && "del" in before && "del" in after) {
      before.del += mid.same + after.del;
      before.ins += mid.same + after.ins;
      parts.splice(i, 2);
    }
  }
  const out: WordRun[] = [];
  for (const p of parts) {
    if ("same" in p) out.push({ op: "same", text: p.same });
    else {
      if (p.del) out.push({ op: "del", text: p.del });
      if (p.ins) out.push({ op: "ins", text: p.ins });
    }
  }
  return out;
}
