// What a picture file is by its bytes. A file's type comes from its name, and a HEIC photo named .jpg opens in Safari
// and then in no other browser: an app asks this before it keeps a picture's own bytes, and draws it anew where not.

/** The kind of picture every browser shows that the bytes of `file` are, whatever its name says. None for anything else. */
export async function pictureKind(file: Blob): Promise<"png" | "jpeg" | "gif" | "webp" | "avif" | undefined> {
  const start = String.fromCharCode(...new Uint8Array(await file.slice(0, 64).arrayBuffer()));
  if (start.startsWith("\x89PNG")) return "png";
  if (start.startsWith("\xff\xd8\xff")) return "jpeg";
  if (start.startsWith("GIF8")) return "gif";
  if (/^RIFF.{4}WEBP/s.test(start)) return "webp";
  if (/^.{4}ftyp(.{4})*?avi[fs]/s.test(start)) return "avif";
  return undefined;
}
