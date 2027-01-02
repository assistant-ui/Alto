// Who a message mentions: "@" and a member's whole name as the members show it, in any case, or @everyone, outside code.
// The host reads them from the words, so a person who types a name, one who picks it and an agent mention alike.
import { keptForm, nameKey } from "../../../packages/protocol/src/file-names";
import { UNSPACED } from "alto-ui/name-start";
import type { Mention } from "./community";

/** Who a mention of everyone names. */
export const EVERYONE = "*";
/** What it is written as: no agent's name. */
export const EVERYONE_NAME = "everyone";

/**
 * Where a mention's "@" may be, for a regular expression with the flag u: not after a letter, digit, "_" or "@" (the
 * letters of UNSPACED may, as in "请看@王伟"), nor in a web address, after its "://" or its domain and "/" (x.com/@Ann).
 * A closing bracket ends the address: "(x.com/a)@Ann".
 */
export const MENTION_START = `(?<!(?![${UNSPACED}])[\\p{L}\\p{N}_@]|(?::/|[\\p{L}\\p{N}]\\.[a-z]{2,}(?::\\d+)?)/[^\\s<>，、。（\\p{Pe}]*)`;
const STARTS = new RegExp(`${MENTION_START}@`, "gu");

/**
 * Where a name ends, for a regular expression with the flag u: no letter, digit or "_" follows, nor a mark that is part
 * of one ("@अमिता" isn't "@अमित"; the selector after an emoji is none). The Korean "님" and the Japanese "さん", written
 * right after a name ("@민지님께서"), may.
 */
export const NAME_END = "(?!(?!님|さん|\\p{Variation_Selector})[\\p{L}\\p{M}\\p{N}_])";
const ENDS = new RegExp(NAME_END, "uy");

/** `names`: who may be mentioned here, EVERYONE among them where the writer may. Two people with one name are both mentioned. */
export function mentionsIn(text: string, names: { id: string; name: string }[]): Mention[] {
  const words = keptForm(text).replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, (code) => " ".repeat(code.length));
  // A capital can be a character more than its small letter (J̌ and ǰ), so a name is as long as it is written in any case.
  const keys = names.map(({ id, name }) => ({ id, key: nameKey(name), lengths: new Set([name, name.toUpperCase(), name.toLowerCase()].map((n) => keptForm(n).length)) }));
  const longest = [...keys].sort((a, b) => b.key.length - a.key.length);
  const found = new Map<string, Mention>();
  for (const { index } of words.matchAll(STARTS)) {
    const reads = ({ key, lengths }: (typeof keys)[number]) => {
      for (const length of lengths) {
        const as = words.slice(index + 1, index + 1 + length);
        ENDS.lastIndex = index + 1 + length;
        if (nameKey(as) === key && ENDS.test(words)) return as;
      }
      return undefined;
    };
    const as = longest.map(reads).find(Boolean);
    if (as) for (const n of keys) if (n.key === nameKey(as)) found.set(n.id, { id: n.id, as });
  }
  return [...found.values()];
}
