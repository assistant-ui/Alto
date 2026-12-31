const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * A name in a .zip that doesn't say it is UTF-8 (fflate's filenameDecoder): macOS writes UTF-8 without saying so. Bytes
 * that aren't UTF-8 are read as Latin-1, as fflate reads them.
 */
export function zipName(bytes: Uint8Array): string {
  try {
    return utf8.decode(bytes);
  } catch {
    return Array.from(bytes, (b) => String.fromCharCode(b)).join("");
  }
}

/** Refuses a .zip with a password, as its list of files says: fflate would give a file stored in it as it is, still encrypted. */
export function refuseLocked(zip: Uint8Array): void {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.length);
  let end = zip.length - 22;
  while (end >= 0 && end > zip.length - 65_558 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) return;
  for (let at = view.getUint32(end + 16, true); at + 46 <= end && view.getUint32(at, true) === 0x02014b50; at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true))
    if (view.getUint16(at + 8, true) & 1) throw new Error("That zip has a password. Make one without a password, and choose that.");
}
