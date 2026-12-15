/**
 * The PR body as its author wrote it, when pr-summary rewrote it: the summarizer reads PRs through `originalOf`.
 * (pr-summary's rewrites put the summary in the body and the author's text in a collapsed <details>, with a
 * placeholder comment for every part it moved, so `originalOf` gives the body back exactly.)
 */
export const MARKER_RE = /<!-- pr-summary:v1 [^>]*-->/;

/**
 * Blocks other bots keep in the body: `<!-- x:start -->…<!-- x:end -->` (TraceHub, Rupic) and
 * `<!-- This is an auto-generated … -->…<!-- end of auto-generated … -->` (cubic, CodeRabbit).
 */
const BOT_BLOCK_RES = [
  /<!--\s*([\w-]+(?::[\w-]+)?):start\s*-->[\s\S]*?<!--\s*\1:end\s*-->/g,
  /<!--\s*This is an auto-generated[^>]*-->[\s\S]*?<!--\s*end of auto-generated[^>]*-->/gi,
];
const botBlocksIn = (text: string) => {
  const found: { start: number; end: number }[] = [];
  for (const re of BOT_BLOCK_RES) for (const m of text.matchAll(re)) found.push({ start: m.index!, end: m.index! + m[0].length });
  found.sort((a, b) => a.start - b.start);
  return found.filter((r, i) => !found.slice(0, i).some((q) => r.start < q.end));
};

/**
 * The body as its author wrote it: for a rewritten body, the collapsed original with every moved part put back
 * (lifted parts and bot blocks as they are now, so later edits to them are kept); any other body as it is.
 */
export function originalOf(body: string): string {
  if (!MARKER_RE.test(body)) return body;
  // We write "\n" around each part; a part's own "\r" (a body edited on the web) stays with it.
  const o = body.match(/<!-- pr-summary:original -->\r?\n([\s\S]*)\n<!-- pr-summary:original-end -->/);
  if (!o) return body;
  const lifted = new Map<string, string>();
  for (const m of body.matchAll(/<!-- pr-summary:lift (\d+) -->\r?\n([\s\S]*?)\n<!-- pr-summary:lift-end \1 -->/g)) lifted.set(m[1]!, m[2]!);
  const close = body.indexOf("</details>", o.index! + o[0].length);
  const tail = close >= 0 ? body.slice(close) : "";
  const bots = botBlocksIn(tail).map((r) => tail.slice(r.start, r.end));
  return o[1]!
    .replace(/<!-- pr-summary:lifted (\d+) -->/g, (_, i: string) => lifted.get(i) ?? "")
    .replace(/<!-- pr-summary:bot (\d+) -->/g, (_, i: string) => bots[Number(i)] ?? "");
}
