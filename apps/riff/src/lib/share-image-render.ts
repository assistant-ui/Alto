/** Paints the share image (see share-image.ts) on a canvas in the browser. */
import { type FontWeight, type ImageLayout, type ImageMeta, type LayoutOptions, type Measure, type OutlineSection, PAGE, canvasScale, layoutShareImage } from "./share-image.ts";

const FONT_FAMILY = `"Geist Variable", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
const font = (size: number, weight: FontWeight) => `${weight} ${size}px ${FONT_FAMILY}`;

/** Lucide's audio-lines bars (the app's icon) on a 24-unit grid: x, then the top and bottom of each bar. */
const MARK_BARS = [
  [2, 10, 13],
  [6, 6, 17],
  [10, 3, 21],
  [14, 8, 15],
  [18, 5, 18],
  [22, 10, 13],
] as const;

/** Paints a layout on a 2D context already scaled to page pixels. */
function paintShareImage(ctx: CanvasRenderingContext2D, layout: ImageLayout) {
  ctx.fillStyle = PAGE.background;
  ctx.fillRect(0, 0, layout.width, layout.height);
  ctx.textBaseline = "alphabetic";
  for (const op of layout.ops) {
    if (op.kind === "text") {
      ctx.font = font(op.size, op.weight);
      ctx.fillStyle = op.color;
      ctx.textAlign = op.align ?? "left";
      ctx.fillText(op.text, op.x, op.y);
      if (op.strike) {
        const w = ctx.measureText(op.text).width;
        ctx.fillRect(op.align === "right" ? op.x - w : op.x, op.y - op.size * 0.3, w, 1.25);
      }
    } else if (op.kind === "dot") {
      ctx.beginPath();
      ctx.arc(op.x, op.y, op.r, 0, Math.PI * 2);
      if (op.hollow) {
        ctx.strokeStyle = op.color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else {
        ctx.fillStyle = op.color;
        ctx.fill();
      }
    } else if (op.kind === "check") {
      const s = op.size;
      ctx.beginPath();
      ctx.moveTo(op.x - s * 0.42, op.y + s * 0.02);
      ctx.lineTo(op.x - s * 0.12, op.y + s * 0.32);
      ctx.lineTo(op.x + s * 0.45, op.y - s * 0.3);
      ctx.strokeStyle = op.color;
      ctx.lineWidth = 2.25;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();
    } else if (op.kind === "rule") {
      ctx.fillStyle = op.color;
      ctx.fillRect(op.x, op.y, op.w, op.h);
    } else {
      ctx.fillStyle = PAGE.ink;
      ctx.beginPath();
      ctx.roundRect(op.x, op.y, op.size, op.size, op.size * 0.27);
      ctx.fill();
      const unit = (op.size * 0.6) / 24;
      const ox = op.x + op.size * 0.2;
      const oy = op.y + op.size * 0.2;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2 * unit;
      ctx.lineCap = "round";
      ctx.beginPath();
      for (const [x, top, bottom] of MARK_BARS) {
        ctx.moveTo(ox + x * unit, oy + top * unit);
        ctx.lineTo(ox + x * unit, oy + bottom * unit);
      }
      ctx.stroke();
    }
  }
}

/** Waits for the app font at the weights the image uses, so the first export isn't set in a fallback. */
async function loadShareFonts() {
  if (typeof document === "undefined" || !document.fonts) return;
  const weights: FontWeight[] = [400, 600];
  await Promise.race([
    Promise.all(weights.map((w) => document.fonts.load(font(16, w), "Riff"))).catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
}

/** Lays out and paints the image in the browser; resolves to the PNG and its size in page pixels. */
export async function renderShareImage(meta: ImageMeta, sections: readonly OutlineSection[], options: LayoutOptions = {}) {
  await loadShareFonts();
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't draw images.");
  const measure: Measure = (text, size, weight) => {
    ctx.font = font(size, weight);
    return ctx.measureText(text).width;
  };
  const layout = layoutShareImage(meta, sections, measure, options);
  const scale = canvasScale(layout.width, layout.height, Math.max(2, Math.min(3, globalThis.devicePixelRatio || 2)));
  canvas.width = Math.round(layout.width * scale);
  canvas.height = Math.round(layout.height * scale);
  const paint = canvas.getContext("2d")!;
  paint.scale(scale, scale);
  paintShareImage(paint, layout);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The image was too large to draw. Try fewer sections.");
  return { blob, width: layout.width, height: layout.height };
}
