// An event's description as text. Google gives it as HTML once somebody formatted it, or where the app that made the
// invite writes HTML.
import { named } from "../../shared/named";

declare const kind: unique symbol;
/** An event's notes as the calendar has them, to the letter, or as somebody typed them to be saved. All that is compared, changed, undone and done again is these. */
export type SavedNotes = string & { readonly [kind]: "saved" };
/** The same notes as words for a person (wordsOf): no formatting, so there is no way back from them. Only ever shown. */
export type ShownNotes = string & { readonly [kind]: "shown" };

const ATTRIBUTE = /\s+([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;
/** The tags read as HTML. Anything else in angle brackets, such as <name@example.com>, is text. */
const TAG = new RegExp(String.raw`<(/?)(a|b|big|blockquote|body|br|center|code|del|div|em|font|h[1-6]|hr|html|html-blob|i|img|ins|li|ol|p|pre|s|small|span|strike|strong|sub|sup|table|tbody|td|tfoot|th|thead|tr|u|ul)((?:${ATTRIBUTE.source})*)\s*/?>`, "gi");
/** Those that start on a line of their own, and what follows them does too. */
const LINES = /^(blockquote|center|div|h[1-6]|hr|li|ol|p|pre|table|tr|ul)$/;
/** Those that end a list item, one with no words too. */
const LIST = /^(li|ol|ul)$/;
/** An address as a link's words may give it. */
const bare = (link: string) => link.trim().replace(/^(https?:\/\/|mailto:|tel:)|\/$/gi, "");

function attribute(attributes: string, key: string) {
  for (const [, name, double, single, unquoted] of attributes.matchAll(ATTRIBUTE)) {
    if (name!.toLowerCase() === key) return named(double ?? single ?? unquoted ?? "").trim();
  }
  return "";
}

function listNumber(attributes: string, key: "start" | "value") {
  const value = attribute(attributes, key);
  const n = Number(value);
  return /^[+-]?\d+$/.test(value) && Number.isSafeInteger(n) ? n : undefined;
}

export function wordsOf(description: SavedNotes): ShownNotes {
  let out = "";
  let at = 0;
  let link: { href: string; from: number } | undefined;
  /** The lists it is in: the number of an ordered one's next item, and undefined for another. */
  const lists: (number | undefined)[] = [];
  /** How long `out` was at a list item's marker: until more is said, the item's words come on its line. */
  let marker: number | undefined;
  const add = (words: string) => {
    // The line breaks between two tags in the source are no lines of the text.
    if (words.trim() || !out.endsWith("\n")) out += named(out.length === marker ? words.trimStart() : words);
  };
  const addHref = () => {
    if (!link) return;
    const label = out.slice(link.from).trim();
    if (bare(label) !== bare(link.href)) out += label ? ` (${link.href})` : link.href;
  };
  for (const tag of description.matchAll(TAG)) {
    add(description.slice(at, tag.index));
    at = tag.index + tag[0].length;
    const [, end, , attributes] = tag;
    const name = tag[2]!.toLowerCase();
    if (name === "br") out += "\n";
    else if (LINES.test(name) && out && !out.endsWith("\n") && (out.length !== marker || (end && LIST.test(name)))) out += "\n";
    if (name === "ol" || name === "ul") {
      if (end) lists.pop();
      else lists.push(name === "ol" ? (listNumber(attributes!, "start") ?? 1) : undefined);
    } else if (name === "li" && !end) {
      const next = lists.at(-1);
      if (next === undefined) out += "- ";
      else {
        const n = listNumber(attributes!, "value") ?? next;
        lists[lists.length - 1] = n + 1;
        out += `${n}. `;
      }
      marker = out.length;
    } else if ((name === "td" || name === "th") && end) out += " ";
    else if (name === "img" && !end) out += attribute(attributes!, "alt");
    else if (name === "a") {
      addHref();
      const href = !end && attribute(attributes!, "href");
      link = href ? { href, from: out.length } : undefined;
    }
  }
  add(description.slice(at));
  addHref();
  return (at ? out.trim() : out) as ShownNotes;
}

/** Whether they say more than their words do. */
export const isFormatted = (description: SavedNotes | undefined) => !!description && (wordsOf(description) as string) !== description;
