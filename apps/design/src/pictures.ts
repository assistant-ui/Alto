import { pictureOf } from "alto-ui/attach";
import { paperImage } from "../shared/jsx";

export async function importPicture(url: string, signal?: AbortSignal) {
  if (!paperImage(url)) throw new Error("Choose a Paper file image.");
  const deadline = AbortSignal.timeout(8000);
  const response = await fetch(url, {
    signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
    credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
  });
  const type = response.headers.get("content-type")?.split(";")[0];
  if (!response.ok || !response.body || !type || !/^image\/(png|jpeg|gif|webp)$/.test(type)) {
    await response.body?.cancel();
    throw new Error("Paper didn't return an image. Check access or supply an inline image.");
  }
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 8_000_000) {
      await reader.cancel();
      throw new Error("Choose a Paper image smaller than 8 MB.");
    }
    chunks.push(new Uint8Array(value));
  }
  const file = new File(chunks, "Paper image", { type });
  const bitmap = await createImageBitmap(file);
  bitmap.close();
  return pictureOf(file, { side: 1600, asIs: 170000, most: 290000 });
}
