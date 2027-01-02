// A picture as somebody gives it, made ready to be kept: its own bytes where every browser can show them, and drawn anew
// where not (a HEIC photo, a drawing) or where it has more pixels than Images works with.
import { fitted, KEPT, type Size } from "../shared/picture";
import { canvasOf } from "./render";

/** How large a drawing, which has no pixels of its own, is drawn on its longer side. */
const DRAWING = 2048;

/** The first picture somebody dropped, pasted or picked, and how many other files came with it. */
export function pictureIn(files: Iterable<File>): { file?: File; more: number; other?: File } {
  const all = [...files];
  const pictures = all.filter((file) => file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|avif|hei[cf]|svg|bmp|tiff?)$/i.test(file.name));
  return { file: pictures[0], more: all.length - 1, other: all[0] };
}

export async function takeIn(file: File): Promise<{ file: File; size: Size; resized: boolean }> {
  const drawing = file.type === "image/svg+xml" || /\.svg$/i.test(file.name);
  const drawn = drawing ? await throughImage(file) : await createImageBitmap(file).catch(() => throughImage(file));
  let is: Size = "naturalWidth" in drawn ? { w: drawn.naturalWidth, h: drawn.naturalHeight } : { w: drawn.width, h: drawn.height };
  if (drawing) {
    if (!is.w || !is.h) is = { w: 300, h: 150 };
    const by = DRAWING / Math.max(is.w, is.h);
    is = { w: Math.round(is.w * by), h: Math.round(is.h * by) };
  }
  if (!is.w || !is.h) throw unreadable(file);
  const size = fitted(is);
  const resized = size.w < is.w || size.h < is.h;
  // Its type comes from its name. HEIC named .jpg opens in Safari, and then in no other browser.
  if (!resized && !drawing && KEPT.includes(file.type) && (await shownEverywhere(file))) return { file, size: is, resized };
  const [canvas, ctx] = canvasOf(size);
  ctx.drawImage(drawn, 0, 0, size.w, size.h);
  // A photo stays a photo: as a PNG it would be many times as large.
  const type = /png|svg|gif|webp|avif|bmp|icon/.test(file.type) || drawing ? "image/png" : "image/jpeg";
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.94));
  if (!blob) throw unreadable(file);
  const name = `${file.name.replace(/\.[^.]+$/, "") || "Picture"}.${type === "image/png" ? "png" : "jpg"}`;
  return { file: new File([blob], name, { type }), size, resized };
}

/** Whether its bytes are a PNG, a JPEG, a GIF, a WebP or an AVIF, whatever its name says. */
async function shownEverywhere(file: File): Promise<boolean> {
  const start = String.fromCharCode(...new Uint8Array(await file.slice(0, 64).arrayBuffer()));
  return /^(\x89PNG|\xff\xd8\xff|GIF8|RIFF.{4}WEBP|.{4}ftyp(.{4})*?avi[fs])/s.test(start);
}

const unreadable = (file: File) => new Error(`${file.name || "This file"} isn't a picture this browser can open.`);
async function throughImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } catch {
    throw unreadable(file);
  } finally {
    // It is decoded: the address isn't read again.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}
