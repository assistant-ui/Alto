import { exportSvg, type Doc } from "../model";
import { measureText } from "./measure";

export type ExportFormat = "png1" | "png2" | "svg";

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeName(name: string): string {
  return name.replace(/[^\p{L}\p{M}\p{N}_\- ]+/gu, "").trim() || "export";
}

async function svgToPng(svg: string, scale: number): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas 2D is unavailable");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encoding failed"))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Downloads the nodes as SVG or PNG (1x / 2x), named after the first one. */
export async function exportNodes(doc: Doc, ids: readonly string[], format: ExportFormat) {
  const svg = exportSvg(doc, ids, (node) => measureText(node).width);
  if (!svg) return;
  const name = safeName(doc.nodes[ids[0] ?? ""]?.name ?? "export");
  if (format === "svg") {
    download(new Blob([svg], { type: "image/svg+xml" }), `${name}.svg`);
    return;
  }
  const scale = format === "png2" ? 2 : 1;
  download(await svgToPng(svg, scale), `${name}${scale === 2 ? "@2x" : ""}.png`);
}
