// What a file's bytes are to a person: text or not, and how big. How two versions differ is alto-ui/diff's.

/** Text git would show: valid UTF-8 with no NUL in its first 8 KB. */
export function asText(bytes: Uint8Array): string | undefined {
  if (bytes.subarray(0, 8000).includes(0)) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const IMAGES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", ico: "image/x-icon" };

/** An image type to preview the file as, by its extension. */
export const imageType = (path: string): string | undefined => {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return Object.hasOwn(IMAGES, ext) ? IMAGES[ext] : undefined;
};

/**
 * An address to show an image from, or undefined for a file that isn't one by its extension. An SVG is a page that can run a
 * script when it's opened by itself, and a file may only be named so: a blob: address of it would run it on Forge's own
 * origin, where changes not committed yet are kept. So it gets a data: address, which has no origin.
 */
export function imageUrl(path: string, data: Uint8Array): string | undefined {
  const type = imageType(path);
  if (!type) return undefined;
  if (type !== "image/svg+xml") return URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type }));
  let bytes = "";
  for (let at = 0; at < data.length; at += 0x8000) bytes += String.fromCharCode(...data.subarray(at, at + 0x8000));
  return `data:${type};base64,${btoa(bytes)}`;
}
