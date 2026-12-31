// The text of a file a person brings in from their device. It is read as the file itself says, by its byte order mark or,
// for a page, its charset, and otherwise as UTF-8. A file that doesn't fit is refused in words, not guessed at: file.text()
// puts "\uFFFD" where the bytes don't fit, and a wrong guess gives other words without a sign.

/** The encoding a byte order mark says. */
export function encodingOf([a, b, c]: Uint8Array): string | undefined {
  if (a === 0xef && b === 0xbb && c === 0xbf) return "utf-8";
  if (a === 0xff && b === 0xfe) return "utf-16le";
  if (a === 0xfe && b === 0xff) return "utf-16be";
  return undefined;
}

/** The encoding a page's <meta> says, as a browser takes it: the first one it knows, and UTF-16, which couldn't be read there, is UTF-8. */
function charset(bytes: Uint8Array): string | undefined {
  const page = new DOMParser().parseFromString(new TextDecoder("latin1").decode(bytes.subarray(0, 65_536)), "text/html");
  for (const meta of page.querySelectorAll("meta")) {
    const said = meta.getAttribute("charset") ?? (/^content-type$/i.test(meta.httpEquiv) ? /charset\s*=\s*["']?\s*([^\s;"']+)/i.exec(meta.content)?.[1] : undefined);
    try {
      if (said) return new TextDecoder(said).encoding.replace(/^utf-16.*/, "utf-8");
    } catch {
      // Not a name a browser knows.
    }
  }
  return undefined;
}

/**
 * What only text read in the wrong encoding has: UTF-16 without its mark and most files that aren't text have a zero byte,
 * and the old encodings of seven bits (ISO-2022-JP), whose bytes all fit UTF-8, change letters with an escape and "$".
 */
const NOT_WORDS = /\0|\x1b\$/;

/** The words of a text's bytes, and whether they are all in `encoding` (UTF-8 for none). `on`: they go on from others, so a byte order mark is a character of theirs. `more`: others follow, so a character cut in two at the end is left out. */
export function wordsOf(bytes: Uint8Array, encoding?: string, on = false, more = false): { text: string; clean: boolean } {
  try {
    const text = new TextDecoder(encoding, { fatal: true, ignoreBOM: on }).decode(bytes, { stream: more });
    return { text, clean: !NOT_WORDS.test(text) };
  } catch {
    return { text: new TextDecoder(encoding, { ignoreBOM: on }).decode(bytes), clean: false };
  }
}

/** The text of `file`, without its byte order mark. Throws, in words for the person, for a file that isn't in the encoding it says, or says none and isn't UTF-8. */
export async function textOf(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const page = file.type === "text/html" || /\.html?$/i.test(file.name);
  const mark = encodingOf(bytes);
  const encoding = mark ?? (page ? charset(bytes) : undefined) ?? "utf-8";
  const save = `save it ${/\.csv$/i.test(file.name) ? 'as "CSV UTF-8"' : page ? "as UTF-8, with that as its charset" : "with UTF-8 as its encoding"}, then try again.`;
  let text: string | undefined;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    // Said below.
  }
  if (text === undefined ? !mark && bytes.includes(0) : NOT_WORDS.test(text)) throw new Error(`${file.name} isn't a text file in UTF-8: if it is text, ${save}`);
  if (text === undefined) throw new Error(encoding === "utf-8" ? `${file.name} isn't UTF-8: ${save}` : `${file.name} says it is ${encoding.toUpperCase()}, but not all of it is: ${save}`);
  return text;
}
