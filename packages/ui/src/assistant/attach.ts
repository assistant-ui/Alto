// What may be attached to a message for a model: pictures, made as small as the model looks at them, and text files. An app
// that keeps pictures of its own makes them small with pictureOf (Baseline).
import { textOf } from "../files/file-text";

/** A picture (a data: address) or a text file, as it was attached. */
export type Attached = { name: string; type: "image" | "text"; data: string };

/** The longer side the model sees a picture at; a bigger one only takes room. */
const SIDE = 1568;
/** A picture's file that goes as it is. */
const SMALL = 250_000;
/** The most of one as it is kept, so that two go in a message. */
const MAX_PICTURE = 420_000;
const MAX_TEXT = 100_000;
const PICTURES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
export const ACCEPT = `${PICTURES.join(",")},text/*,application/json,application/javascript,application/xml,image/svg+xml,.md,.ts,.tsx,.jsx`;

const dataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** The kind a picture's first bytes say it is, which its name may not: a model refuses a picture called another kind. */
async function kindOf(file: File): Promise<string | undefined> {
  const head = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (head.startsWith("\x89PNG")) return "image/png";
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (head.startsWith("GIF8")) return "image/gif";
  if (head.startsWith("RIFF") && head.endsWith("WEBP")) return "image/webp";
  return undefined;
}

/**
 * A picture's file as a data: address: as it is up to `asIs` bytes, else a JPEG no longer than `side` on its longer side and
 * about `most` characters. Throws in words for one that can't be read.
 */
export async function pictureOf(file: File, { side: longest, asIs, most }: { side: number; asIs: number; most: number }): Promise<string> {
  if (!PICTURES.includes(file.type)) throw new Error(`${file.name} isn't a picture that can be read.`);
  // Opened even where it goes as it is: one that isn't a picture would be refused by the model at every later message.
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error(`${file.name} isn't a picture that can be read.`);
  });
  const kind = await kindOf(file);
  if (kind && file.size <= asIs) {
    picture.close();
    return dataUrl(new Blob([file], { type: kind }));
  }
  const canvas = document.createElement("canvas");
  const pen = canvas.getContext("2d")!;
  // Smaller until it fits: a busy picture is a big file at any quality.
  for (let side = longest, quality = 0.8; ; side *= 0.75, quality = 0.7) {
    const k = Math.min(1, side / Math.max(picture.width, picture.height));
    canvas.width = Math.round(picture.width * k);
    canvas.height = Math.round(picture.height * k);
    // A see-through picture is on white, as a JPEG has no see-through.
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, canvas.width, canvas.height);
    // The usual, "low", leaves a large picture with jagged lines. (A canvas forgets this with each new size.)
    pen.imageSmoothingQuality = "medium";
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", quality);
    if (data.length > most && side > longest / 4) continue;
    picture.close();
    return data;
  }
}

/** A file as it is attached; throws in words for one the assistant can't read. */
export async function attach(file: File): Promise<Attached> {
  if (PICTURES.includes(file.type)) return { name: file.name, type: "image", data: await pictureOf(file, { side: SIDE, asIs: SMALL, most: MAX_PICTURE }) };
  const text = await textOf(file);
  if (text.length > MAX_TEXT) throw new Error(`${file.name} is too long: a text file may have ${MAX_TEXT.toLocaleString("en")} characters.`);
  return { name: file.name, type: "text", data: text };
}
