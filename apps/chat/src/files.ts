// What may be attached: pictures, made as small as the model looks at them, and text files.
import type { Attached } from "../backend/src/chat";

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

/** A file as it is attached; throws in words for one the assistant can't read. */
export async function attach(file: File): Promise<Attached> {
  if (PICTURES.includes(file.type)) {
    if (file.size <= SMALL) return { name: file.name, type: "image", data: await dataUrl(file) };
    const picture = await createImageBitmap(file).catch(() => {
      throw new Error(`${file.name} isn't a picture Chat can read.`);
    });
    const canvas = document.createElement("canvas");
    const pen = canvas.getContext("2d")!;
    // Smaller until it fits: a busy picture is a big file at any quality.
    for (let side = SIDE, quality = 0.8; ; side *= 0.75, quality = 0.7) {
      const k = Math.min(1, side / Math.max(picture.width, picture.height));
      canvas.width = Math.round(picture.width * k);
      canvas.height = Math.round(picture.height * k);
      // A see-through picture is on white, as a JPEG has no see-through.
      pen.fillStyle = "#fff";
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/jpeg", quality);
      if (data.length > MAX_PICTURE && side > 400) continue;
      picture.close();
      return { name: file.name, type: "image", data };
    }
  }
  const text = await file.text();
  if (text.includes("\0")) throw new Error(`Chat can't read ${file.name}: it takes pictures and text files.`);
  if (text.length > MAX_TEXT) throw new Error(`${file.name} is too long: a text file may have ${MAX_TEXT.toLocaleString("en")} characters.`);
  return { name: file.name, type: "text", data: text };
}
