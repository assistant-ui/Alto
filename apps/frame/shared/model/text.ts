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
 */
export function withTextBoxes<T extends Op>(nodes: Readonly<Record<string, SceneNode>>, ops: readonly T[]): T[] {
  const now: Record<string, SceneNode | undefined> = { ...nodes };
  return ops.map((op) => {
    if (op.type === "create") now[op.node.id] = op.node;
    const was = op.type === "set" ? now[op.id] : undefined;
    if (op.type !== "set" || was?.type !== "text") return op;
    const node = { ...was, ...op.props } as TextNode;
    now[op.id] = node;
    if ((node.content === was.content && node.fontSize === was.fontSize) || op.props.width !== undefined || op.props.height !== undefined) return op;
    const [high, wide] = [textHeight(node.content, node.fontSize), estimateTextWidth(node.content, node.fontSize)];
    const width = Math.max(was.width, Math.ceil(Math.min(wide, (was.width * wide) / (estimateTextWidth(was.content, was.fontSize) || 1))));
    const height = Math.max(high, was.height + high - textHeight(was.content, was.fontSize));
    // From where its lines are aligned, so they stay where they were.
    const box = { x: was.x - (width - was.width) * { left: 0, center: 0.5, right: 1 }[node.align], width, height };
    now[op.id] = { ...node, ...box, ...op.props } as TextNode;
    return { ...op, props: { ...box, ...op.props } };
  });
}
