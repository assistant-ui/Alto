import { xmlText } from "alto-ui/xml-text";
import type { FontFamily } from "./types";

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

/**
 * Rough width without a DOM (0.55 em per character). The canvas replaces it
 * with a real measurement; this keeps the model usable on its own.
 */
export function estimateTextWidth(content: string, fontSize: number): number {
  return Math.max(...textLines(content).map((line) => line.length)) * fontSize * 0.55;
}
