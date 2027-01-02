// A block's words, two ways: the inline Markdown the file keeps (shared/doc.ts says which), and runs of text with
// their marks, which the editor turns into Lexical's nodes and back (editor.ts). A place in a block is an offset in
// its plain text, where a line break counts one.

export const MARKS = ["bold", "italic", "underline", "strike", "code", "highlight"] as const;
export type Mark = (typeof MARKS)[number];
export const BIT: Record<Mark, number> = { bold: 1, italic: 2, underline: 4, strike: 8, code: 16, highlight: 32 };

import { BREAK_TAG } from "../../shared/markdown-table";
import { named } from "../../shared/named";
import { COLORS, lineBreaks, linkEnd, MAX_LINK, type Color } from "./doc";

/** The colors words can be written in, and stand on: a name each (doc.ts), which the page draws in its own light and dark (styles.css). */
export { COLORS, type Color };
export const colorOf = (name: string | undefined): Color | undefined => COLORS.find((c) => c === name);

/** Some text with the same marks all through (BIT, added up), its color and the color it stands on if it has them, and, in a link, where it goes. */
export type Run = { text: string; marks: number; href?: string; color?: Color; bg?: Color };

export const plain = (runs: Run[]): string => runs.map((r) => r.text).join("");
export const length = (runs: Run[]): number => runs.reduce((n, r) => n + r.text.length, 0);

/** The same runs with neighbours that are alike put together, and none empty. */
export function tidy(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = out.at(-1);
    if (last && last.marks === run.marks && last.href === run.href && last.color === run.color && last.bg === run.bg) last.text += run.text;
    else out.push({ ...run });
  }
  return out;
}

/** The runs from `from` to `to`. */
export function slice(runs: Run[], from: number, to = Infinity): Run[] {
  const out: Run[] = [];
  let at = 0;
  for (const run of runs) {
    const a = Math.max(from - at, 0);
    const b = Math.min(to - at, run.text.length);
    if (a < b) out.push({ ...run, text: run.text.slice(a, b) });
    at += run.text.length;
  }
  return out;
}

/** The link around `at`, if it is in one: where it starts and ends. */
export function linkAt(runs: Run[], at: number): { from: number; to: number; href: string } | undefined {
  let start = 0;
  let found: { from: number; to: number; href: string } | undefined;
  for (const run of runs) {
    const end = start + run.text.length;
    if (run.href && found?.href === run.href && found.to === start) found.to = end;
    else if (found && at >= found.from && at <= found.to) return found;
    else found = run.href ? { from: start, to: end, href: run.href } : undefined;
    start = end;
  }
  return found && at >= found.from && at <= found.to ? found : undefined;
}

/** A link to another page: "page:" and that page's file, by its id. The page opens it in Alto (main.tsx). */
const PAGE = /^page:[\w.:-]{1,128}$/;
/** The page a link is to, by its file's id, if it is to one. */
export const pageOf = (href: string | undefined): string | undefined => (href && PAGE.test(href) ? href.slice(5) : undefined);

/** Somebody on the page, tagged in its words: "person:" and their id in this app. */
const PERSON = /^person:[\w.:-]{1,128}$/;
const personOf = (href: string | undefined): string | undefined => (href && PERSON.test(href) ? href.slice(7) : undefined);

/** A day in the words: "date:" and the day, as "date:2026-12-26". Its words say it as the one who wrote it writes days. */
const DATE = /^date:(\d{4}-\d\d-\d\d)$/;
export const dateOf = (href: string | undefined): string | undefined => {
  const day = DATE.exec(href ?? "")?.[1];
  // Date can roll February 29 into March. Its ISO date must match the day as written.
  return day && new Date(day).toJSON()?.startsWith(day) ? day : undefined;
};
/** Whether a link is a person or a day tagged in the words, which goes nowhere. */
export const isTag = (href: string | undefined): boolean => !!(personOf(href) || dateOf(href));

/** Where Alto is, and where it was before: a link anywhere else isn't Alto's, whatever its path. */
const ALTO = ["https://alto-os.com", "https://appos.assistant-ui.workers.dev"];
/** What of Alto's a web link goes to, if to one: a file of any app, an app, or a conversation in Chat (alto.files.links()). */
export const inAlto = (href: string | undefined): "file" | "app" | "chat" | undefined => {
  const url = href ? URL.parse(href) : null;
  if (!url || !ALTO.includes(url.origin)) return undefined;
  const [, did, id] = /^\/a\/(did%3A[^/]+)(\/.)?/i.exec(url.pathname) ?? [];
  return did ? (id ? "file" : "app") : /^\/chat\/./.test(url.pathname) ? "chat" : undefined;
};

/** A link a page may hold: http, https or mailto, with https put before a bare address; or one to another page, a person or a day. Undefined for anything else, also for an address relative to where the words came from (./a.md, #top): a page is nowhere for it to lead from. Saved pages are read with it, so a stricter rule turns their links into text: a new address goes through newLinkOf. */
export function linkOf(typed: string): string | undefined {
  const text = typed.trim();
  if (!text || /\s|^\.{1,2}\/|^[/?#]/.test(text)) return undefined;
  if (PAGE.test(text) || isTag(text)) return text;
  const href = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  if (!/^(https?:\/\/|mailto:)[^\s]+$/i.test(href) || href.replace(/%2[89]/g, ")").length > MAX_LINK) return undefined;
  // Every version of Pages ends a link at a plain ")", so none is written; nor a "(" that would take the ")" after the link.
  return href.includes(")") || linkEnd(`${href}))`, 0) !== href.length ? href.replace(/[()]/g, (ch) => (ch === "(" ? "%28" : "%29")) : href;
}

/** linkOf for an address that comes in new, typed or pasted: one no browser can open is refused. */
export function newLinkOf(typed: string): string | undefined {
  const href = linkOf(typed);
  return href && /^(https?|mailto):/i.test(href) && !URL.canParse(href) ? undefined : href;
}

// Markdown

/** Four or more of one sign in a row, in Markdown from outside: whether a space comes before them, whether one is on both sides, and whether they are text (fromMarkdown). */
type Row = { signs: number; spaced: boolean; alone: boolean; text?: boolean };
/** `row`: the row a sign is in, and `left` how many of it are left from there on. */
type Sign = { open: boolean; close: boolean; row: Row | undefined; left: number };
/** A row of "_" in Markdown from outside, or the "__" and the "_" of three: whether it begins or ends a mark. */
type Under = { t: "_"; s: string; mark: boolean };
/** A picture in Markdown from outside. Pages shows none from another site, which would hear of everyone who reads the page: it is a link to it, of its words. */
type Picture = { t: "picture"; alt: string; href: string };
type Token = { t: "text"; s: string } | { t: "break"; s: string } | { t: "code"; s: string } | ({ t: "**" | "*" | "~~" | "==" } & Sign) | Under | Picture | { t: "color"; name?: Color } | { t: "bg"; name?: Color } | { t: "<u>" } | { t: "</u>" } | { t: "[" } | { t: "]("; href: string };

/** What each sign marks its words as. */
const SIGN = { "**": BIT.bold, "*": BIT.italic, "~~": BIT.strike, "==": BIT.highlight };

const space = (ch: string | undefined) => ch === undefined || /\s/.test(ch);
/** Whether a character beside a "_" is a word's: no space and no sign, but for a path's and LaTeX's, as in "src/__tests__/a.ts" and "\hat{y}_i = x_{j}". */
const wordy = (ch: string | undefined) => ch !== undefined && /[^\s\p{P}\p{S}\p{Cs}]|[/{}\\]/u.test(ch);
/** A web address in the words, up to its last letter or digit. */
const ADDRESS = /https?:\/\/[^\s<\]]*[\p{L}\p{N}]/uy;
/** A picture up to its address: its words, and what the address begins with if it is a whole one. One by reference has none. */
const PICTURE = /!\[((?:[^[\]\\]|\\[^])*)\](?:\(([a-z][a-z\d+.-]*:)?)?/iy;
/** Headings keep the spaces around each break. Other blocks absorb them and a following newline. */
const HEADING_BREAK = new RegExp(BREAK_TAG.source, "iy");
const BREAKS = new RegExp(`(?:${BREAK_TAG.source}[^\\S\\n]*)+\\n?`, "iy");
/** A tag of HTML that is neither that one nor Pages' own. Words with one can be a page's source, where each "<br>" is to stay. */
const HTML = /<\/?(?!(?:br|u|color|bg)\b)[a-z][\w-]*[\s/>]/i;
export const hasHtml = (md: string) => HTML.test(md.replace(/`[^`]*`/g, ""));
/** A color's tag at the start of what is given: its start, with one of the names, or its end. Made when it is read with: doc.ts reads with this file too, and may load after it. */
const tagOf = () => new RegExp(`^<(?:(/)(color|bg)|(?:(color|bg) (${COLORS.join("|")})))>`);

const openingNumber = (dot: RegExp) => new RegExp(String.raw`^([^\S\n]*\d+)${dot.source}(?=\s|$)`);
export const OPENING_NUMBER = openingNumber(/\./);
/** Only a block read from Markdown treats the dot in "1986\. A year" as escaped. Stored words keep the backslash. */
export const ESCAPED_NUMBER = openingNumber(/\\\./);
/** Markdown from outside, not a page's own: which of its lines can start with an escaped number, and where a reference link with this label leads. */
export type Outside = { heading?: boolean; numbers?: "first" | "each"; links?: (label: string) => string | undefined };

/**
 * Where the code whose first backtick is at `start` ends: the next backtick with no backslash before it, or -1. Nothing
 * else in it marks words. One right after the first is no code: the two are text, and with no end so is all the rest.
 */
function codeEnd(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === "`") return i;
    if (text[i] === "\\" && (text[i + 1] === "`" || text[i + 1] === "\\")) i++;
  }
  return -1;
}

/** A backslash before ASCII punctuation in an address in Markdown from outside. */
const ADDRESS_ESCAPE = /\\([!-/:-@[-`{-~])/g;
/** Read character references only between escapes. The odd parts are the escaped signs themselves, so "\&amp;" stays "&amp;". */
const readAddress = (text: string) => text.split(ADDRESS_ESCAPE).map((part, i) => (i % 2 ? part : named(part))).join("").replace(/[ \t<>"\\]/g, encodeURIComponent);
/** Between angle brackets an address can contain spaces, tabs and unpaired parentheses. */
const BRACKETED = /<[^<>\r\n]+>/y;
/** After an address in Markdown from outside, skip spaces and an optional title. */
const TITLE = /\s+(?:(?:"(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\[^])*'|\((?:[^()\\]|\\[^])*\))\s*)?\)/y;
/** Where a link or a picture leads, and where its Markdown ends. `cited`: the words of one that is a number (referenceAt). */
type Target = { href: string; end: number; cited?: string };
/** Where the address of a link or a picture that starts at `start` leads and ends, where a page can hold it. */
function addressAt(md: string, start: number, outside?: string): Target | undefined {
  while (outside && (md[start] === " " || md[start] === "\t")) start++;
  let end: number;
  let bracketed: string | undefined;
  if (outside && md[start] === "<") {
    BRACKETED.lastIndex = start;
    if (!BRACKETED.test(outside)) return undefined;
    end = BRACKETED.lastIndex;
    bracketed = md.slice(start + 1, end - 1);
  } else end = linkEnd(outside ?? md, start, !!outside);
  let afterTitle: number | undefined;
  if (end >= 0 && md[end] !== ")") {
    TITLE.lastIndex = end;
    if (TITLE.test(md)) afterTitle = TITLE.lastIndex;
    else if (bracketed) return undefined;
    else end = linkEnd(outside ?? md, start);
  }
  if (end < 0) return undefined;
  const address = bracketed ?? md.slice(start, end);
  if (outside && !bracketed && /[ \t]/.test(address)) return undefined;
  const href = outside ? newLinkOf(readAddress(address)) : linkOf(address);
  return href ? { href, end: afterTitle ?? end + 1 } : undefined;
}

/** Words in brackets, as both of "[Reuters][1]". */
const BRACKETS = /\[((?:[^[\]\\]|\\[^])*)\]/y;
/** What a pattern that is read from a place (y) finds at `start`. */
const matchAt = (pattern: RegExp, md: string, start: number) => {
  pattern.lastIndex = start;
  return pattern.exec(md);
};
const labelOf = (words: string) => words.trim().replace(/\s+/g, " ").toLowerCase();
/** The line a reference link leads by: `[1]: https://… "Title"`. A footnote's, "[^1]: …", is none. */
const DEFINITION = /^ {0,3}\[(?!\^|\s*\])((?:[^[\]\\]|\\[^])+)\]:[ \t]*(?:<([^<>]+)>|([^\s<]\S*))(?:[ \t]+(?:".*"|'.*'|\(.*\)))?\s*$/;
/** Its label, and its address where that is a whole one that a page can hold. */
export function definitionIn(line: string): { label: string; href: string } | undefined {
  const [, label, bracketed, bare = bracketed] = DEFINITION.exec(line) ?? [];
  const address = bare && readAddress(bare);
  const href = address && /^[a-z][a-z\d+.-]*:/i.test(address) ? newLinkOf(address) : undefined;
  return href ? { label: labelOf(label!), href } : undefined;
}
/**
 * Where the reference link whose words are between the "[" at `start` and the "]" at `end` leads and ends: "[Reuters][1]",
 * "[Reuters][]" or "[Reuters]". A number alone is a citation (`cited`): "$50[1][2]" has two, and doesn't read "$501".
 */
function referenceAt(md: string, start: number, end: number, links: Outside["links"]): Target | undefined {
  if (!links) return undefined;
  const words = matchAt(BRACKETS, md, start)?.[1];
  const [next = "", label] = matchAt(BRACKETS, md, end + 1) ?? [];
  const cited = words && /^\d+$/.test(words) ? links(words) : undefined;
  if (cited) return { href: cited, end: end + 1 + (!label || label === words ? next.length : 0), cited: `[${words}]` };
  const href = links(labelOf(label || words || ""));
  return href ? { href, end: end + 1 + next.length } : undefined;
}

function tokens(md: string, outside?: Outside): Token[] {
  const out: Token[] = [];
  const TAG = tagOf();
  // An escaped ")" belongs to the address. Keep offsets into md while looking for the one that ends it.
  const addresses = outside && md.includes("](") ? md.replace(ADDRESS_ESCAPE, "xx") : undefined;
  const numbers = outside?.numbers;
  const breaking = outside && BREAK_TAG.test(md) && (outside.heading ? HEADING_BREAK : !hasHtml(md) && BREAKS);
  let row: Row | undefined;
  let rowEnd = 0;
  let addressEnd = 0;
  let afterSlash = -1;
  const open: Under[] = [];
  /** In Markdown from outside, each "[" with no "]" yet, by its place in `md` and in `out`. */
  const brackets: { at: number; token: number }[] = [];
  const text = (s: string) => {
    const last = out.at(-1);
    if (last?.t === "text") last.s += s;
    else out.push({ t: "text", s });
  };
  for (let i = 0; i < md.length; ) {
    const ch = md[i]!;
    if (outside && i >= rowEnd && (ch === "*" || ch === "~" || ch === "=")) {
      rowEnd = i + 1;
      while (md[rowEnd] === ch) rowEnd++;
      row = rowEnd - i < 4 ? undefined : { signs: rowEnd - i, spaced: space(md[i - 1]), alone: space(md[i - 1]) && space(md[rowEnd]) };
    }
    if (outside && ch === "h" && i >= addressEnd) {
      ADDRESS.lastIndex = i;
      if (ADDRESS.test(md)) addressEnd = ADDRESS.lastIndex;
    }
    // A code span can run across quoted lines. Let its reader below take those lines whole.
    const number =
      numbers &&
      (i === 0 || (numbers === "each" && md[i - 1] === "\n")) &&
      ESCAPED_NUMBER.exec(md.slice(i));
    const breaks = breaking && ch === "<" ? matchAt(breaking, md, i)?.[0] : undefined;
    if (number) {
      text(number[1] + ".");
      i += number[0].length;
    } else if (ch === "\\" && i + 1 < md.length && ("\\*~`[]<=".includes(md[i + 1]!) || (outside && "_!#>|".includes(md[i + 1]!)))) {
      text(md[i + 1]!);
      i += 2;
    } else if (ch === "`") {
      // A code's words are plain, but for a backslash before a backtick or another backslash.
      const end = codeEnd(md, i);
      if (end > i + 1) out.push({ t: "code", s: md.slice(i + 1, end).replace(/\\([`\\])/g, "$1") });
      else text(md.slice(i, end < 0 ? undefined : end + 1));
      i = end < 0 ? md.length : end + 1;
    } else if (ch === "*") {
      const n = md[i + 1] === "*" ? 2 : 1;
      // It opens before a word and closes after one: "2 * 3" is a star.
      out.push({ t: n === 2 ? "**" : "*", open: !space(md[row ? rowEnd : i + n]), close: row ? !row.spaced : !space(md[i - 1]), row, left: rowEnd - i });
      i += n;
    } else if (outside && ch === "_") {
      // CommonMark's: it opens before a word and closes after one, the nearest that is open. In a word ("snake_case") or
      // an address it is a letter, and four or more are a line to write on.
      let end = i + 1;
      while (md[end] === ch) end++;
      const marks = i >= addressEnd && end - i < 4;
      // A slash separates single underscores in "_he_/_she_". In "__tests__/__mocks__" the first pair closes without making the folder bold.
      const slash = end === i + 1 && md[end] === "/" && md[end + 1] === "_" && md[end + 2] !== "_";
      const folder = end === i + 2 && md[end] === "/";
      const opens = marks && !space(md[end]) && (i === afterSlash || !wordy(md[i - 1]));
      const closes = marks && !space(md[i - 1]) && (slash || folder || !wordy(md[end]));
      for (const s of end - i === 3 ? ["__", "_"] : [md.slice(i, end)]) {
        const from = closes ? open.findLastIndex((o) => o.s === s) : -1;
        const token: Under = { t: "_", s, mark: from >= 0 && !folder };
        if (from >= 0) {
          open.splice(from, 1)[0]!.mark = token.mark;
          if (slash) afterSlash = end + 1;
        } else if (opens) open.push(token);
        out.push(token);
      }
      i = end;
    } else if (md.startsWith("~~", i) || md.startsWith("==", i)) {
      out.push({ t: ch === "~" ? "~~" : "==", open: true, close: !row?.spaced, row, left: rowEnd - i });
      i += 2;
    } else if (ch === "<" && TAG.test(md.slice(i, i + 16))) {
      // A color's start, <color red> or <bg red>, or its end, </color> or </bg>.
      const [all, , ended, started, name] = TAG.exec(md.slice(i, i + 16))!;
      out.push({ t: (ended ?? started) as "color" | "bg", ...(started && { name: colorOf(name) }) });
      i += all.length;
    } else if (md.startsWith("<u>", i)) {
      out.push({ t: "<u>" });
      i += 3;
    } else if (md.startsWith("</u>", i)) {
      out.push({ t: "</u>" });
      i += 4;
    } else if (breaks) {
      const last = out.at(-1);
      if (breaking === BREAKS && last?.t === "text") last.s = last.s.trimEnd();
      i += breaks.length;
      out.push({ t: "break", s: "\n".repeat(breaks.split("<").length - 1) });
    } else if (outside && md.startsWith("![", i)) {
      PICTURE.lastIndex = i;
      const [all = ch, alt, scheme = ""] = PICTURE.exec(md) ?? [];
      const start = i + all.length - scheme.length;
      const named = all.endsWith("]");
      const to = named ? referenceAt(md, i + 1, start - 1, outside.links) : /^[ \t]*<?https?\\?:/i.test(md.slice(start)) ? addressAt(md, start, addresses) : undefined;
      if (to && !to.cited) {
        out.push({ t: "picture", alt: plain(fromMarkdown(alt!, {})), href: to.href });
        i = to.end;
      } else {
        // One beside the file the words came from stays as it is written, as a link to there does (linkOf).
        text(scheme || named ? ch : all);
        i += scheme || named ? 1 : all.length;
      }
    } else if (ch === "[") {
      if (outside) brackets.push({ at: i, token: out.length });
      out.push({ t: "[" });
      i++;
    } else if (ch === "]" && (outside || md[i + 1] === "(")) {
      const from = brackets.pop();
      // The inner brackets of "[[1]](https://…)" are words of that link.
      const to = md[i + 1] === "(" ? addressAt(md, i + 2, addresses) : from && !(brackets.length && md.startsWith("](", i + 1)) && referenceAt(md, from.at, i, outside?.links);
      if (to) {
        if (to.cited) out.splice(-1, 1, { t: "text", s: to.cited });
        out.push({ t: "](", href: to.href });
        // A link holds no other link, so none begins before this one and ends after it.
        brackets.length = 0;
      } else {
        // Brackets that are no link can be among a link's words.
        if (from) out[from.token] = { t: "text", s: "[" };
        text(ch);
      }
      i = to ? to.end : i + 1;
    } else {
      text(ch);
      i++;
    }
  }
  return out;
}

/**
 * A block's inline Markdown as runs. A mark with no end is the characters it was written with.
 *
 * In Markdown from `outside`, so are four or more of one sign ("****1234", "==== Notes ===="), unless they end a mark
 * that is open, as in "**API*****v2***". A page's own words are read without this: two people who format one word
 * at once can leave "*****API*****".
 */
export function fromMarkdown(md: string, outside?: Outside): Run[] {
  const all = tokens(lineBreaks(md), outside);
  // Between a space and a word, four or five of "=" or "~" can be where one mark ends and the next begins: "==one ====two==".
  const ends = new Set<string>();
  for (const token of all.toReversed()) {
    if (token.t !== "~~" && token.t !== "==") continue;
    if (token.row?.spaced) token.close = !token.row.alone && token.row.signs < 6 && ends.has(token.t);
    if (token.close) ends.add(token.t);
  }
  const runs: Run[] = [];
  let marks = 0;
  /** The marks of "_": a "*" ends none of them. */
  let under = 0;
  let href: string | undefined;
  let color: Color | undefined;
  let bg: Color | undefined;
  // Only words on both sides make a break tag count. Marks and link delimiters add no words.
  let lastWord = 0;
  const add = (text: string, more = 0, br = false) => {
    if (!text || (br && !runs.length)) return;
    runs.push({ text, marks: marks | under | more, ...(href && { href }), ...(color && { color }), ...(bg && { bg }) });
    if (!br) lastWord = runs.length;
  };
  const later = (i: number, fits: (t: Token) => boolean) => all.slice(i + 1).some(fits);
  all.forEach((token, i) => {
    if (token.t === "text" || token.t === "break") add(token.s, 0, token.t === "break");
    else if (token.t === "code") add(token.s, BIT.code);
    else if (token.t === "_") {
      if (token.mark) under ^= token.s === "_" ? BIT.italic : BIT.bold;
      else add(token.s);
    } else if (token.t === "picture") {
      // In a link's words, as a README's badges are, it leads where the link does.
      const link = href;
      href ??= token.href;
      add(token.alt || token.href);
      href = link;
    } else if ("row" in token) {
      const { t, row, open, close, left } = token;
      const on = marks & SIGN[t];
      if (row && (row.text || left > 3) && !(on && close)) {
        row.text = true;
        add(t);
      } else if (on ? close : open && later(i, (o) => "row" in o && o.t === t && o.close)) marks ^= SIGN[t];
      else add(t);
    } else if (token.t === "color" || token.t === "bg") {
      // A color lasts to its end, or to the next one of its kind. One with no end is the characters it was written with.
      const { t, name } = token;
      if (name && !later(i, (o) => o.t === t && !o.name)) add(`<${t} ${name}>`);
      else if (!name && !(t === "color" ? color : bg)) add(`</${t}>`);
      else if (t === "color") color = name;
      else bg = name;
    } else if (token.t === "<u>") {
      if (!(marks & BIT.underline) && later(i, (t) => t.t === "</u>")) marks |= BIT.underline;
      else add("<u>");
    } else if (token.t === "</u>") {
      if (marks & BIT.underline) marks &= ~BIT.underline;
      else add("</u>");
    } else if (token.t === "[") {
      // A link's words hold no other link: its end is the first one after it.
      const end = all.slice(i + 1).find((t) => t.t === "[" || t.t === "](");
      if (!href && end?.t === "](") href = end.href;
      else add("[");
    } else if (href) href = undefined;
    else add(`](${token.href})`);
  });
  runs.length = lastWord;
  return tidy(runs);
}

// An equals sign is escaped only before another: two together are what marks a highlight. A "<" only where it would
// start one of the tags.
const escaped = (text: string, outside?: boolean) => {
  const words = text.replace(/[\\*~`[\]]|<(?=\/?u>|\/?(?:color|bg)[ >])|=(?==)/g, "\\$&");
  return outside ? words.replace(/(?<![a-z\d])_|_(?![a-z\d])|<(?=br[^\S\n]*\/?>)/gi, "\\$&") : words;
};

/** A block's words as Markdown for outside, where "_" marks words too, "![" starts a picture, a link can have a title and "<br>" ends a line: what would be read so there gets a backslash. */
export function toOutside(md: string): string {
  if (!/[_!]|\]\(|\\[#>|]|<br/i.test(md)) return md;
  const runs = fromMarkdown(md);
  // Other Markdown readers also treat links like "![x](mailto:a@b.c)" as pictures.
  if (!md.includes("![") && JSON.stringify(fromMarkdown(md, {})) === JSON.stringify(runs)) return md;
  return toMarkdown(runs, true);
}

/** Runs as a block's inline Markdown, or as Markdown for `outside`. Bold and italic end at a word, so the space at either end of one is outside it. */
export function toMarkdown(runs: Run[], outside?: boolean): string {
  // Most rows are plain words, and all rows of a page are read at every key.
  if (runs.length === 1 && !runs[0]!.marks && !runs[0]!.href && !runs[0]!.color && !runs[0]!.bg) return escaped(runs[0]!.text, outside);
  // Each run as its words, and the space at either end of them by itself.
  const pieces = runs.flatMap((run) => (run.text.match(/^\s+|\S(?:.*\S)?|\s+$/gs) ?? []).map((text) => ({ ...run, text })));
  for (const bit of [BIT.bold, BIT.italic]) {
    for (let i = 0; i < pieces.length; ) {
      if (!(pieces[i]!.marks & bit) || pieces[i]!.marks & BIT.code) {
        i++;
        continue;
      }
      let end = i;
      while (end < pieces.length && pieces[end]!.marks & bit) end++;
      let a = i;
      let b = end;
      while (a < b && space(pieces[a]!.text[0])) pieces[a++]!.marks &= ~bit;
      while (b > a && space(pieces[b - 1]!.text[0])) pieces[--b]!.marks &= ~bit;
      i = end;
    }
  }
  let out = "";
  // Keep the last run until we know whether its final "=" would join a highlight's opening or closing "==".
  let words = "";
  let marks = 0;
  let href: string | undefined;
  let color: Color | undefined;
  let bg: Color | undefined;
  /** What ends and begins between two pieces: the link's end, then the marks and the colors, then a link's start. */
  const turn = (next: number, to: string | undefined, c?: Color, b?: Color) => {
    const tint = (c !== color ? (color ? "</color>" : "") + (c ? `<color ${c}>` : "") : "") + (b !== bg ? (bg ? "</bg>" : "") + (b ? `<bg ${b}>` : "") : "");
    color = c;
    bg = b;
    const changed = marks ^ next;
    const close = (changed & marks & BIT.highlight ? "==" : "") + (changed & marks & BIT.strike ? "~~" : "") + (changed & marks & BIT.underline ? "</u>" : "") + (changed & marks & BIT.italic ? "*" : "") + (changed & marks & BIT.bold ? "**" : "");
    const open = (changed & next & BIT.bold ? "**" : "") + (changed & next & BIT.italic ? "*" : "") + (changed & next & BIT.underline ? "<u>" : "") + (changed & next & BIT.strike ? "~~" : "") + (changed & next & BIT.highlight ? "==" : "");
    const between = (href && to !== href ? `](${outside ? href.replace(/\\|&#?\w+;/g, "\\$&") : href})` : "") + close + tint + open + (to && to !== href ? "[" : "");
    if (between.startsWith("==")) words = words.replace(/=$/, "\\=");
    if (outside && between === "[") words = words.replace(/!$/, "\\!");
    out += words + between;
    marks = next;
    href = to;
  };
  for (const { text, marks: now, href: to, color: c, bg: b } of tidy(pieces)) {
    turn(now & ~BIT.code, to, c, b);
    words = now & BIT.code ? `\`${text.replace(/[\\`]/g, "\\$&")}\`` : escaped(text, outside);
  }
  turn(0, undefined);
  return out;
}
