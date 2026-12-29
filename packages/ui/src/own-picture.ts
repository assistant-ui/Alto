/**
 * `src` as the address to show a picture from, where that asks nobody else: a file of the page's own, or data. None for any
 * other: whoever keeps it would learn who looked, and when. Decided by where a browser would go for it, not by how it is written.
 */
export function ownPicture(src: string | undefined): string | undefined {
  const url = src ? URL.parse(src, document.baseURI) : undefined;
  return url && (url.protocol === "data:" || url.origin === location.origin) ? url.href : undefined;
}
