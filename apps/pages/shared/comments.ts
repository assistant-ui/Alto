import { stretch } from "alto-ui/rebase";
import { apply, CODES, LISTS, SOLIDS, type Comment, type Edit, type Page } from "./doc";
import { fromMarkdown, plain } from "./inline";

/** A quote has one space wherever the page had any white space, including a line break. */
function quotePattern(quote: string) {
  const words = quote.trim().split(/\s+/).filter(Boolean).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length) return undefined;
  return new RegExp(words.join("\\s+"), "g");
}

/** Where a quote is in a text: the match nearest to `from`, of those that begin before `end`. */
export function nearestQuote(text: string, quote: string, from = 0, end = Infinity): { index: number; long: number } | undefined {
  let found: { index: number; long: number } | undefined;
  for (const { 0: match, index } of text.matchAll(quotePattern(quote) ?? /(?!)/g)) if (index < end && (!found || Math.abs(index - from) < Math.abs(found.index - from))) found = { index, long: match.length };
  return found;
}

/** An edit and the comments that move with their words, on the page and in the file. */
export function applyWithComments(page: Page & { comments: Comment[] }, edit: Edit, keep?: (comment: Comment) => void): Set<string> {
  if (!page.comments.length) return apply(page, edit);
  if (edit.words) {
    const { from, to } = edit.words;
    const before = page.blocks[from.id];
    if (!before || (edit.remove?.includes(from.id) && !page.blocks[to.id])) return apply(page, edit);
    const was = CODES.includes(before.kind) ? before.text : plain(fromMarkdown(before.text));
    const touched = apply(page, edit);
    if (!page.blocks[to.id]) return touched;
    for (const comment of page.comments) {
      // Words over several blocks aren't in this one whole: they begin at `from`.
      const at = comment.block === from.id && comment.quote ? (nearestQuote(was, comment.quote, comment.from)?.index ?? comment.from ?? 0) : undefined;
      if (at === undefined || at < from.at) continue;
      comment.block = to.id;
      const now = at - from.at + to.at;
      if (now) comment.from = now;
      else delete comment.from;
      keep?.(comment);
    }
    return touched;
  }
  // A paste at the start of a block can put the same words before a quote.
  if (!edit.put || (!edit.place && !edit.remove)) return apply(page, edit);
  const [host, other] = edit.put.filter((b) => page.blocks[b.id]);
  if (!host || other) return apply(page, edit);
  const { id } = host;
  const quotes = page.comments.filter((c) => c.block === id && c.quote);
  if (!quotes.length) return apply(page, edit);

  // The file may already have someone else's edits in these words.
  const before = { ...page.blocks[id]! };
  const order = [...page.order];
  const touched = apply(page, edit);
  const after = page.blocks[id];
  const { from, to, toB } = stretch(order, page.order);
  // Only lines added just above this block, or taken back from there by Undo.
  if (!after || order[to] !== id || to === toB || (from !== to && from !== toB)) return touched;
  const [original, joined] = toB > to ? [before, after] : [after, before];
  if (joined.kind !== "text" || CODES.includes(original.kind) || SOLIDS.includes(original.kind) || LISTS.includes(original.kind)) return touched;
  const was = plain(fromMarkdown(before.text));
  const now = plain(fromMarkdown(after.text));
  if (!was || !now || was === now || !(toB > to ? now.endsWith(was) : was.endsWith(now))) return touched;
  const by = now.length - was.length;
  for (const comment of quotes) {
    // Without an offset the page marks the first match, which needn't be at the start of the block.
    const at = (comment.from ?? quotePattern(comment.quote!)?.exec(was)?.index ?? 0) + by;
    if (at < 0 || at >= now.length || at === (comment.from ?? 0)) continue;
    if (at) comment.from = at;
    else delete comment.from;
    keep?.(comment);
  }
  return touched;
}
