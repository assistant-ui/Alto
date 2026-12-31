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
 * has no browser to measure them in, and auto layout places the next layer by the box. As high as the lines are; the
 * width only grows, by about as much as the words do: a box may be wide on purpose, for a line centered in it.
 * Size each text once a batch, as a long text takes long to measure.
 */
export function withTextBoxes<T extends Op>(nodes: Readonly<Record<string, SceneNode>>, ops: readonly T[]): T[] {
  const made = new Map<string, SceneNode>();
  const texts = new Map<string, { was: TextNode; given: Partial<TextNode>; at: number }>();
  ops.forEach((op, i) => {
    if (op.type === "create") { made.set(op.node.id, op.node); texts.delete(op.node.id); }
    if (op.type !== "set") return;
    const was = texts.get(op.id)?.was ?? made.get(op.id) ?? nodes[op.id];
    if (was?.type !== "text") return;
    const text = texts.get(op.id) ?? { was, given: {}, at: i };
    texts.set(op.id, text);
    Object.assign(text.given, op.props);
    if (op.props.content !== undefined || op.props.fontSize !== undefined) text.at = i;
  });

  const boxes = new Map<number, { x?: number; width: number; height: number }>();
  for (const { was, given, at } of texts.values()) {
    const node = { ...was, ...given };
    if ((node.content === was.content && node.fontSize === was.fontSize) || given.width !== undefined || given.height !== undefined) continue;
    const [high, wide] = [textHeight(node.content, node.fontSize), estimateTextWidth(node.content, node.fontSize)];
    const before = estimateTextWidth(was.content, was.fontSize);
    // Far outside the estimate, the box was too narrow or left room on purpose. Otherwise the same
    // letters scale with the font, even when they're wider than average.
    let needed = wide;
    if (before > 0 && was.width >= before / 2 && was.width <= before * 2) {
      needed =
        node.content === was.content
          ? (was.width * node.fontSize) / was.fontSize
          : Math.min(wide, (was.width * wide) / before);
    }
    const width = Math.max(was.width, Math.ceil(needed));
    const height = Math.max(high, was.height + high - textHeight(was.content, was.fontSize));
    // From where its lines are aligned, so they stay where they were.
    const x = was.x - (width - was.width) * { left: 0, center: 0.5, right: 1 }[node.align];
    boxes.set(at, given.x === undefined ? { x, width, height } : { width, height });
  }
  return ops.map((op, i) => {
    const box = boxes.get(i);
    return box && op.type === "set" ? { ...op, props: { ...box, ...op.props } } : op;
  });
}
