// A picture on its way to the board: a file a person dropped, pasted or chose, made small enough to send (a request
// carries 1 MB at most, MAX_IMAGE_CHARS; a board shared by a link takes much less), with the size
// it is shown at.
import { pictureKind } from "alto-ui/picture-kind";
import { MAX_IMAGE_CHARS } from "../shared/board";

/** `stilled`: it moved, and had to be drawn again, which keeps one frame. */
type Picture = { data: string; w: number; h: number; stilled?: boolean };

export const NO_PICTURE = "That file isn't a picture a board can show.";

/** A file that didn't come onto the board, and why. */
export type Left = { file: Blob; why: string };

/** What the board says of them: one in the words for its reason, more by name, or by number where names don't tell them apart. */
export function leftOut(all: readonly Left[]): string {
  if (all.length === 1) return all[0]!.why;
  return [...new Set(all.map((l) => l.why))].map((why) => {
    const files = all.filter((l) => l.why === why).map((l) => l.file);
    const n = files.length;
    const names = files.map((f) => (f instanceof File ? f.name : ""));
    const who = names.some((name) => !name) || new Set(names).size < n ? `${n} ${why === NO_PICTURE ? "file" : "picture"}${n > 1 ? "s" : ""}`
      : n > 3 ? `${names[0]}, ${names[1]}, and ${n - 2} more`
      : n === 3 ? `${names[0]}, ${names[1]}, and ${names[2]}`
      : names.join(" and ");
    if (why !== NO_PICTURE) return `${why} ${who} ${n > 1 ? "aren't" : "isn't"} on the board.`;
    return `${who} ${n > 1 ? "aren't pictures" : "isn't a picture"} a board can show.`;
  }).join(" ");
}

/** The kinds a board keeps as they are, when small enough. Anything else the browser can show is drawn again as one of them. */
const KEPT = /^image\/(png|jpeg|webp|gif)$/;
/** The longest side a picture is drawn again at, and what it shrinks by until its data fits. */
const LONGEST = 1600;

const read = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("That file couldn't be read."));
    reader.readAsDataURL(file);
  });

export const STILLED = "An animation too large for this board is on it as a still picture.";

/** One notice of all that pictures brought along: those left out, and after them that an animation among the rest stands still. */
export const brought = (left: readonly Left[], stilled: boolean): string => [...(left.length ? [leftOut(left)] : []), ...(stilled ? [STILLED] : [])].join(" ");

/** Whether a GIF, WebP or PNG has more than one frame. */
function moves(bytes: Uint8Array): boolean {
  const word = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (word(8) === "WEBP") return word(12) === "VP8X" && !!(bytes[20]! & 2);
  if (word(1) === "PNG\r") {
    const v = new DataView(bytes.buffer);
    for (let at = 8; at + 8 <= bytes.length && word(at + 4) !== "IDAT"; at += 12 + v.getUint32(at)) if (word(at + 4) === "acTL") return true;
    return false;
  }
  if (word(0) !== "GIF8") return false;
  /** The room a table of colors takes, by the byte that says so. */
  const colors = (says: number) => (says & 128 ? 3 << ((says & 7) + 1) : 0);
  let frames = 0;
  for (let at = 13 + colors(bytes[10]!); at < bytes.length; at++) {
    if (bytes[at] === 0x2c) {
      if (++frames > 1) return true;
      at += 11 + colors(bytes[at + 9]!);
    } else if (bytes[at] === 0x21) at += 2;
    else return false;
    // Its data, in parts that each say their length; 0 ends them.
    while (bytes[at]) at += bytes[at]! + 1;
  }
  return false;
}

/** The picture in `file`, as data the board takes, at most `max` characters: as it is when it fits, else drawn smaller until it does. */
export async function pictureOf(file: Blob, max = MAX_IMAGE_CHARS): Promise<Picture> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => Promise.reject(new Error(NO_PICTURE)));
    const { naturalWidth: w, naturalHeight: h } = img;
    if (!w || !h) throw new Error(NO_PICTURE);
    // Its type comes from its name. HEIC named .jpg opens in Safari, and then in no other browser: that one is drawn again.
    if (KEPT.test(file.type) && KEPT.test(`image/${await pictureKind(file)}`)) {
      const data = await read(file);
      if (data.length <= max) return { data, w, h };
    }
    // Draw SVGs at full resolution for zooming. Bitmaps keep their own size if smaller.
    const first = file.type.split(";")[0] === "image/svg+xml" ? LONGEST : Math.min(LONGEST, Math.max(w, h));
    const least = Math.min(64, Math.max(w, h));
    for (let longest = first; longest >= least; longest = Math.floor(longest * 0.75)) {
      const k = longest / Math.max(w, h);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w * k));
      canvas.height = Math.max(1, Math.round(h * k));
      const pen = canvas.getContext("2d")!;
      pen.drawImage(img, 0, 0, canvas.width, canvas.height);
      // WebP keeps what is see-through. Where the browser can't write it, or it is too large, the picture goes as a JPEG, on white.
      for (const type of ["image/webp", "image/jpeg"]) {
        if (type === "image/jpeg") {
          pen.globalCompositeOperation = "destination-over";
          pen.fillStyle = "#fff";
          pen.fillRect(0, 0, canvas.width, canvas.height);
        }
        const data = canvas.toDataURL(type, 0.86);
        if (data.startsWith(`data:${type}`) && data.length <= max) return { data, w, h, stilled: moves(new Uint8Array(await file.arrayBuffer())) };
      }
    }
    throw new Error("That picture is too large for a board.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
