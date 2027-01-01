let graphemes: Intl.Segmenter | undefined;
/** The first `count` letters as a person sees them: a flag is one, and so is an emoji made of several. */
const lettersOf = (text: string, count: number) => Array.from((graphemes ??= new Intl.Segmenter()).segment(text), (one) => one.segment).slice(0, count).join("").toUpperCase();

/** What stands on a tile for a name that has no picture. */
export const firstLetter = (name: string): string => lettersOf(name.trim(), 1) || "?";

/** What stands for a person without a picture: their first and last names' letters, or the first two of the one they have. A handle's "@" is none. */
export function initials(name: string): string {
  const words = name.trim().replace(/^@\s*/, "").split(/\s+/);
  return words.length > 1 ? firstLetter(words[0]!) + firstLetter(words.at(-1)!) : lettersOf(words[0]!, 2) || "?";
}
