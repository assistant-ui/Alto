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
