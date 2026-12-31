import { xmlText } from "alto-ui/xml-text";
import type { FontFamily, Op, SceneNode, TextNode } from "./types";

/** Line height as a multiple of font size, shared by the canvas, measuring and SVG export. */
export const LINE_HEIGHT = 1.25;

export const FONT_STACKS: Record<FontFamily, string> = {
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  serif: 'ui-serif, Georgia, Cambria, "Times New Roman", Times, serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
};

/** Baseline of line `i` from the box top: half the leading, then the ascent (about 0.8 em for system fonts). */
export function textBaseline(i: number, fontSize: number): number {
  const lineHeight = fontSize * LINE_HEIGHT;
  return i * lineHeight + (lineHeight - fontSize) / 2 + fontSize * 0.8;
}

/** The lines as drawn and measured: a character an SVG can't hold is a space in both. */
export function textLines(content: string): string[] {
  return xmlText(content).split("\n");
}

/** Height of a text box for `content` at `fontSize`. */
export function textHeight(content: string, fontSize: number): number {
  return textLines(content).length * fontSize * LINE_HEIGHT;
}

/** Characters drawn about twice as wide as a letter: Chinese, Japanese and Korean. */
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff01-\uff60]/g;

/**
 * Rough width without a DOM (0.55 em per character, twice that for a wide one). The canvas replaces it
 * with a real measurement; this keeps the model usable on its own.
 */
export function estimateTextWidth(content: string, fontSize: number): number {
  return Math.max(...textLines(content).map((line) => line.replace(WIDE, "xx").length)) * fontSize * 0.55;
}

/**
 * `ops` with room for the words where a set gives a text other ones, or another size, and no width or height: an agent
 * has no browser to measure them in, and auto layout places the next layer by the box. Scale the width with the font
 * for the same words in a box that fits. Otherwise only widen it, as it may leave room on purpose.
 * Size each text once a batch, as a long text takes long to measure.
 */
export function withTextBoxes<T extends Op>(nodes: Readonly<Record<string, SceneNode>>, ops: readonly T[]): T[] {
  const current = new Map<string, { node: SceneNode; widthFrom?: TextNode; heightFrom?: TextNode }>();
  const texts = new Map<string, { node: TextNode; widthFrom: TextNode; heightFrom: TextNode; at: number }>();
  const sameText = (a: TextNode, b: TextNode) => a.content === b.content && a.fontSize === b.fontSize;
  ops.forEach((op, i) => {
    if (op.type === "create") {
      current.set(op.node.id, { node: op.node });
      texts.delete(op.node.id);
    }
    if (op.type !== "set") return;
    const last = current.get(op.id);
    const prev = last?.node ?? nodes[op.id];
    if (prev?.type !== "text") return;
    const node = { ...prev, ...op.props };
    const changed = !sameText(node, prev);
    if (changed && (op.props.width !== undefined || op.props.height !== undefined)) {
      current.set(op.id, { node });
      texts.delete(op.id);
      return;
    }
    // A width and a height can be given for different words or font sizes between edits.
    const text = {
      node,
      widthFrom: op.props.width !== undefined ? node : (last?.widthFrom ?? prev),
      heightFrom: op.props.height !== undefined ? node : (last?.heightFrom ?? prev),
    };
    current.set(op.id, text);
    if (changed) texts.set(op.id, { ...text, at: i });
  });

  const sized = [...ops];
  for (const { node, widthFrom: was, heightFrom, at } of texts.values()) {
    if (sameText(node, was) && sameText(node, heightFrom)) continue;
    const [high, wide] = [textHeight(node.content, node.fontSize), estimateTextWidth(node.content, node.fontSize)];
    const before = estimateTextWidth(was.content, was.fontSize);
    const fits = before > 0 && was.width >= before / 2 && was.width <= before * 2;
    let width: number;
    if (fits && node.content === was.content) {
      // Keep fractional pixels for the return trip. Rounding error at either limit must still leave the box in range.
      const scaled = (was.width * node.fontSize) / was.fontSize;
      width = Math.max(wide / 2, Math.min(wide * 2, scaled));
    } else {
      const needed = fits ? Math.min(wide, (was.width * wide) / before) : wide;
      width = Math.max(was.width, Math.ceil(needed));
    }
    const height = Math.max(high, heightFrom.height + high - textHeight(heightFrom.content, heightFrom.fontSize));
    // From where its lines are aligned, so they stay where they were.
    const x = node.x - (width - was.width) * { left: 0, center: 0.5, right: 1 }[node.align];
    const op = sized[at]!;
    if (op.type === "set") sized[at] = { ...op, props: { x, width, height, ...op.props } };
  }
  return sized;
}
