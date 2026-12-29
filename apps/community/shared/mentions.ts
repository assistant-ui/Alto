// Who a message mentions: "@" and a member's whole name as the members show it, in any case, or @everyone, outside code.
// The host reads them from the words, so a person who types a name, one who picks it and an agent mention alike.
import type { Mention } from "./community";

/** Who a mention of everyone names. */
export const EVERYONE = "*";
/** What it is written as: no agent's name. */
export const EVERYONE_NAME = "everyone";

/** `names`: who may be mentioned here, EVERYONE among them where the writer may. Two people with one name are both mentioned. */
export function mentionsIn(text: string, names: { id: string; name: string }[]): Mention[] {
  const words = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, (code) => " ".repeat(code.length));
  const longest = [...names].sort((a, b) => b.name.length - a.name.length);
  const found = new Map<string, Mention>();
  for (const { index } of words.matchAll(/(?<![\p{L}\p{N}_@])@/gu)) {
    const reads = (name: string) => {
      const as = words.slice(index + 1, index + 1 + name.length);
      return as.toLowerCase() === name.toLowerCase() && !/^[\p{L}\p{N}_]/u.test(words.slice(index + 1 + name.length)) ? as : undefined;
    };
    const as = longest.map((n) => reads(n.name)).find(Boolean);
    if (as) for (const n of names) if (n.name.toLowerCase() === as.toLowerCase()) found.set(n.id, { id: n.id, as });
  }
  return [...found.values()];
}
