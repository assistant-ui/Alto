// What a file somebody saves is called, made from words of theirs: a title, a name, what they asked for.

let letters: Intl.Segmenter | undefined;
const utf8 = new TextEncoder();

/** The first `most` letters of `text`, each whole as a person sees it (an emoji, a letter with its accents), in at most `bytes` of UTF-8. */
export function wholeLetters(text: string, most: number, bytes = Infinity): string {
  let short = "";
  for (const { segment } of (letters ??= new Intl.Segmenter()).segment(text)) {
    bytes -= utf8.encode(segment).length;
    if (most-- <= 0 || bytes < 0) break;
    short += segment;
  }
  return short;
}

/** `name` as a file is saved, with `ending` (".png"): without what file systems refuse, and short enough for each. `otherwise`: what it is called where nothing of it is left. */
export function saveName(name: string, ending: string, otherwise: string, most = 80): string {
  const clean = name
    .normalize("NFC")
    // Characters Windows, macOS or iOS refuse in names, control characters, and halves of a character.
    .replace(/[\\/:*?"<>|\s\p{Cc}\p{Cs}]+/gu, " ")
    // Leading dots hide a file; trailing dots and spaces are dropped by Windows.
    .replace(/^[.\s]+|[.\s]+$/g, "");
  // Linux takes names of 255 bytes, and 80 letters can be more.
  const short = wholeLetters(clean, most, 255 - utf8.encode(ending).length).trim();
  return `${short || otherwise}${ending}`;
}
