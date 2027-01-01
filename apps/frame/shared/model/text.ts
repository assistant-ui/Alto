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
 * Rough width without a DOM: 0.6 em per character (twice that for a wide one), 0.7 for a digit, a currency or a math sign,
 * 0.8 for a capital, 0.4 more for an M or W, small or capital, and for %, & and @, and 0.7 for all in a mono font. Chosen
 * so that common labels fit, bold ones too. The canvas replaces it with a real measurement; this keeps the model usable
 * on its own.
 */
export function estimateTextWidth({ content, fontFamily, fontSize }: Pick<TextNode, "content" | "fontFamily" | "fontSize">): number {
  const em = (line: string) => {
    const { length } = line.replace(WIDE, "xx");
    const count = (chars: RegExp) => line.match(chars)?.length ?? 0;
    return fontFamily === "mono" ? length * 0.7 : length * 0.6 + count(/[\d\p{Sc}\p{Sm}]/gu) * 0.1 + count(/\p{Lu}/gu) * 0.2 + count(/[MW%&@]/gi) * 0.4;
  };
  return Math.max(...textLines(content).map(em)) * fontSize;
}

/** How much of the spare width falls before the words. */
export function textOffset(align: TextNode["align"], spare: number): number {
  return spare * { left: 0, center: 0.5, right: 1 }[align];
}

/**
 * `ops` with room for the words where a set gives a text other ones, or another size, and no width or height: an agent
 * has no browser to measure them in, and auto layout places the next layer by the box. The box keeps its width as long as
 * the words' estimated width fits in it, and gets that estimate otherwise. It never gets narrower.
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
    const [high, wide] = [textHeight(node.content, node.fontSize), estimateTextWidth(node)];
    const width = Math.max(was.width, Math.ceil(wide));
    const height = Math.max(high, heightFrom.height + high - textHeight(heightFrom.content, heightFrom.fontSize));
    // From where its lines are aligned, so they stay where they were.
    const x = node.x - textOffset(node.align, width - was.width);
    const op = sized[at]!;
    if (op.type === "set") sized[at] = { ...op, props: { x, width, height, ...op.props } };
  }
  return sized;
}
