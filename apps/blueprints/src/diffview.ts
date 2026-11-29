// A change as a plain file diff: the unified diff the LiveWorker makes (backend/src/diff.ts), its lines red and green
// with both line numbers, like a code diff. A line that changed shows its changed words darker (the `diff` package).
import { diffWordsWithSpace } from "diff";
import { el } from "./markdown";

type Row = { mark: " " | "-" | "+"; text: string; old?: number; new?: number };

/** Lines a and b as words that stayed and changed, or null when too little stayed for that to help. */
function words(a: string, b: string): { old: Node[]; new: Node[] } | null {
  const parts = diffWordsWithSpace(a, b);
  const kept = parts.filter((p) => !p.added && !p.removed).reduce((n, p) => n + p.value.trim().length, 0);
  if (kept < 0.4 * Math.max(a.trim().length, b.trim().length)) return null;
  const side = (drop: "added" | "removed") => parts.filter((p) => !p[drop]).map((p) => (p.added || p.removed ? el("mark", {}, p.value) : document.createTextNode(p.value)));
  return { old: side("added"), new: side("removed") };
}

function line(r: Row, content?: Node[]): HTMLElement {
  const kind = r.mark === "+" ? "add" : r.mark === "-" ? "del" : "same";
  return el(
    "div",
    { className: `line ${kind}` },
    el("span", { className: "ln", "aria-hidden": "true" }, r.old === undefined ? "" : String(r.old)),
    el("span", { className: "ln", "aria-hidden": "true" }, r.new === undefined ? "" : String(r.new)),
    el("span", { className: "sign", "aria-label": kind === "add" ? "added" : kind === "del" ? "removed" : undefined }, r.mark === " " ? "" : r.mark),
    el("span", { className: "text" }, ...(content ?? [r.text || " "])),
  );
}

/** The diff's hunks as elements, and each hunk (where "next change" goes). An empty diff says so. */
export function diffView(unified: string): { node: HTMLElement; hunks: HTMLElement[] } {
  const node = el("div", { className: "diff" });
  const hunks: HTMLElement[] = [];
  let hunk: HTMLElement | undefined;
  let old = 0;
  let neu = 0;
  let run: Row[] = [];
  const flush = () => {
    // A run of removed lines then added ones: pair them in order, each pair's words diffed.
    const dels = run.filter((r) => r.mark === "-");
    const adds = run.filter((r) => r.mark === "+");
    const pairs = new Map<Row, Node[]>();
    for (let i = 0; i < Math.min(dels.length, adds.length); i++) {
      const w = words(dels[i]!.text, adds[i]!.text);
      if (w) {
        pairs.set(dels[i]!, w.old);
        pairs.set(adds[i]!, w.new);
      }
    }
    for (const r of run) hunk!.append(line(r, pairs.get(r)));
    run = [];
  };
  for (const text of unified.split("\n")) {
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (head) {
      if (hunk) flush();
      old = Number(head[1]);
      neu = Number(head[2]);
      hunk = el("div", { className: "hunk" }, el("div", { className: "hunk-head" }, old === 0 && neu === 1 ? "New text" : `Line ${neu}`));
      hunks.push(hunk);
      node.append(hunk);
      continue;
    }
    // "\ No newline at end of file" is about the line before it, not a line.
    if (!hunk || !text || text.startsWith("\\")) continue;
    const mark = text[0] as Row["mark"];
    const r: Row = { mark, text: text.slice(1) };
    if (mark === "-") r.old = old++;
    else if (mark === "+") r.new = neu++;
    else {
      r.old = old++;
      r.new = neu++;
      flush();
      hunk.append(line(r));
      continue;
    }
    // A removed line after added ones starts a new run.
    if (mark === "-" && run.some((x) => x.mark === "+")) flush();
    run.push(r);
  }
  if (hunk) flush();
  if (!hunks.length) node.append(el("p", { className: "note" }, "No line changes."));
  return { node, hunks };
}

/** Lines added and removed in a unified diff. */
export function tally(unified: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of unified.split("\n")) {
    if (l.startsWith("+")) added++;
    else if (l.startsWith("-")) removed++;
  }
  return { added, removed };
}
