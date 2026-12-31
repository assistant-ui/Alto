import { estimateTextWidth, FONT_STACKS, textHeight, textLines } from "../../shared/model/text";
import type { TextNode } from "../../shared/model/types";

let context: CanvasRenderingContext2D | null = null;

/** The box a text node's content needs, measured with the browser's fonts. */
export function measureText(node: Pick<TextNode, "content" | "fontFamily" | "fontSize" | "fontWeight">): { width: number; height: number } {
  context ??= document.createElement("canvas").getContext("2d");
  const height = textHeight(node.content, node.fontSize);
  if (!context) return { width: estimateTextWidth(node.content, node.fontSize), height };
  context.font = `${node.fontWeight} ${node.fontSize}px ${FONT_STACKS[node.fontFamily]}`;
  const width = Math.max(...textLines(node.content).map((line) => context?.measureText(line).width ?? 0));
  return { width: Math.ceil(width) + 1, height };
}
