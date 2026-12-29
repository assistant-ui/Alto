// A recording's state goes to its file in parts (backend/index.ts), each its own request, and a request to the file is
// at most 1 MB of bytes. A part is measured as it travels: JSON-encoded (quotes and escapes grow) as UTF-8 (a
// non-Latin character is 2 to 4 bytes), never cut inside a surrogate pair.

/** The most bytes one part's JSON encoding takes, well under the 1 MB a request carries with its other arguments. */
export const PART_BYTES = 700_000;

const encoder = new TextEncoder();
const bytes = (s: string) => encoder.encode(JSON.stringify(s)).length;

/** `text` in parts whose JSON encoding is at most `max` bytes each; one part (maybe empty) at least. */
export function splitParts(text: string, max = PART_BYTES): string[] {
  const parts: string[] = [];
  let at = 0;
  while (at < text.length || !parts.length) {
    // At most `max` characters fit (each is a byte at least); halve the guess until it fits, then grow it back.
    let end = Math.min(text.length, at + max);
    while (end > at + 1 && bytes(text.slice(at, end)) > max) end = at + Math.max(1, Math.floor((end - at) / 2));
    let step = Math.max(1, Math.floor((end - at) / 2));
    while (step >= 1 && end < text.length) {
      const next = Math.min(text.length, end + step);
      if (bytes(text.slice(at, next)) <= max) end = next;
      else step = Math.floor(step / 2);
    }
    // Never between the two halves of one character.
    const code = text.charCodeAt(end - 1);
    if (end < text.length && end - 1 > at && code >= 0xd800 && code <= 0xdbff) end--;
    parts.push(text.slice(at, end));
    at = end;
    if (at >= text.length) break;
  }
  return parts;
}
