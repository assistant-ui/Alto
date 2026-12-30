// An email's HTML made safe to show: DOMPurify in this browser's own parser, then a pass that keeps nothing able to
// reach out. Shown in a shadow root as these nodes, never parsed again, so the email's styles stay inside
// it and a style's text never becomes markup. Besides this, the page's own CSP (scripts from the app
// only, styles, images and fonts from the app or inline or data: only) stops what might be left.
//
// - No scripts, frames, objects, forms or inputs, meta, link or base, SVG or MathML, media.
// - Remote images never load: an <img> keeps only a data: source (inline images); every other one goes, counted.
// - CSS stays (newsletters need it) but can't import or fetch: this browser reads it, and only what uses functions known to fetch nothing, and data: images, is kept.
// - No <ruby>: its words stay, a reading in parentheses.
// - Links (and image map areas) open outside the app (http, https, mailto only), without the app as referrer.
import { plainRuby } from "alto-ui/plain-ruby";
import DOMPurify from "dompurify";

const FORBID_TAGS = ["form", "input", "button", "textarea", "select", "option", "iframe", "frame", "frameset", "object", "embed", "script", "noscript", "meta", "link", "base", "svg", "math", "video", "audio", "source", "track", "template", "portal", "dialog", "picture"];
const FORBID_ATTR = ["srcset", "formaction", "action", "background", "ping", "poster", "xlink:href", "lowsrc", "dynsrc"];
const DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp|bmp|avif);base64,/i;
const SAFE_LINK = /^(https?:|mailto:)/i;

// ---- An email's CSS. What it promises:
//
// 1. Nothing in it makes this browser fetch: a declaration is read by the browser alone, and gets in only if every
//    function in what the browser read is one of FUNCTIONS or an inline image.
// 2. That doesn't rest on how the text is cut into rules and declarations (pieces): what gets in was judged after the
//    cut, a new rule starts empty, and no text is parsed again. A wrong cut can only cost an email some of its look.
// 3. What uses only those looks as the email wrote it, variables and later overrides included, and what is counted as
//    not loaded could have fetched.

/** The functions a value may use. Whatever takes an address (url, image-set, src, …) isn't one, nor what a browser adds later. */
const FUNCTIONS = new Set(
  (
    "attr rgb rgba hsl hsla hwb lab lch oklab oklch color color-mix light-dark var env calc min max clamp round mod rem abs sign " +
    "linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient repeating-conic-gradient " +
    "-webkit-linear-gradient -webkit-radial-gradient -webkit-repeating-linear-gradient -webkit-repeating-radial-gradient -webkit-gradient from to color-stop " +
    "matrix matrix3d translate translatex translatey translatez translate3d scale scalex scaley scalez scale3d rotate rotatex rotatey rotatez rotate3d skew skewx skewy perspective " +
    "blur brightness contrast drop-shadow grayscale hue-rotate invert opacity saturate sepia " +
    "cubic-bezier steps linear rect inset circle ellipse polygon path counter counters repeat minmax fit-content"
  ).split(" "),
);
const INLINE_IMAGE = /url\(\s*(["']?)data:image\/(png|jpe?g|gif|webp|bmp|avif);base64,[a-z0-9+/=%\s]*\1\s*\)/gi;

/** Whether a value fetches nothing: no function but those above, and inline images. One the browser itself writes with a backslash could hide a name. */
function quiet(value: string): boolean {
  const rest = value.replace(INLINE_IMAGE, " ");
  return !rest.includes("\\") && [...rest.matchAll(/([^\s(),;:'"/*+]*)\(/g)].every(([, name]) => !name || FUNCTIONS.has(name.toLowerCase()));
}

/** Whether what is taken out could have fetched, and so counts as not loaded. */
const fetches = (css: string) => /(?:url|image|image-set|src|cross-fade)\(|\\/i.test(css);

const CLOSERS: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const BARE_URL = /url\(\s*(?![\s"'])/iy;

/** Where what starts at `i` ends: a comment, a string, an escape, an address without quotes, or one character. */
function after(css: string, i: number): number {
  const c = css[i]!;
  if (c === "\\") return i + 2;
  if (c === "/" && css[i + 1] === "*") {
    const end = css.indexOf("*/", i + 2);
    return end < 0 ? css.length : end + 2;
  }
  BARE_URL.lastIndex = i;
  const quoted = c === '"' || c === "'";
  if (!quoted && !((c === "u" || c === "U") && BARE_URL.test(css))) return i + 1;
  const end = quoted ? c : ")";
  let at = quoted ? i + 1 : BARE_URL.lastIndex;
  while (at < css.length && css[at] !== end && !(quoted && "\n\r\f".includes(css[at]!))) at += css[at] === "\\" ? 2 : 1;
  return at + 1;
}

/** CSS cut at its own semicolons and blocks: `head{block}`, or `head` alone. */
function pieces(css: string): { head: string; block?: string }[] {
  const all: { head: string; block?: string }[] = [];
  const closers: string[] = [];
  let start = 0;
  let first = -1;
  let open = -1;
  const cut = (end: number, block?: string) => {
    all.push({ head: css.slice(start, open < 0 ? end : open), block });
    start = end + 1;
    first = open = -1;
  };
  for (let i = 0; i < css.length; ) {
    const next = after(css, i);
    const c = css[i]!;
    if (first < 0 && next === i + 1 && c.trim()) first = i;
    if (next !== i + 1) {
      // A string, a comment: nothing to cut at.
    } else if (closers.length && c === closers.at(-1)) {
      closers.pop();
      if (!closers.length && open >= 0) cut(i, css.slice(open + 1, i));
    } else if (!closers.length && c === ";") cut(i);
    else if (Object.hasOwn(CLOSERS, c)) {
      // A custom property's value may have braces of its own.
      if (c === "{" && !closers.length && !css.startsWith("--", first)) open = i;
      closers.push(CLOSERS[c]!);
    }
    i = next;
  }
  if (open >= 0) cut(css.length, css.slice(open + 1));
  else if (start < css.length) cut(css.length);
  return all;
}

type Said = { name: string; value: string; priority: string };
const alone = document.createElement("i").style;

/** What this browser makes of a declaration by itself, as far as it is quiet, and whether something that could fetch is left out. */
function judged(text: string): { said: Said[]; removed: boolean } {
  alone.cssText = text;
  const said: Said[] = [];
  const read = alone.cssText;
  const take = (name: string) => {
    const value = alone.getPropertyValue(name);
    const custom = name.startsWith("--");
    if ((!value.trim() && !custom) || !quiet(value)) return false;
    // An empty value would take the property out.
    said.push({ name, value: value || " ", priority: alone.getPropertyPriority(name) });
    return true;
  };
  // As written first: only a shorthand itself says what a var() in it is.
  const name = read.slice(0, read.indexOf(":"));
  if (!name.startsWith("--") && take(name)) alone.removeProperty(name);
  let all = true;
  for (const name of [...alone]) if (!take(name)) all = false;
  return { said, removed: !all && fetches(read) };
}

/** Puts declarations into a clean style, in their order and the !important ones last; answers how many could have fetched and are left out. */
function quietStyle(style: CSSStyleDeclaration, declarations: string[]): number {
  const all = declarations.filter((d) => d.trim()).map(judged);
  const said = all.flatMap((d) => d.said);
  for (const d of [...said.filter((d) => !d.priority), ...said.filter((d) => d.priority)]) style.setProperty(d.name, d.value, d.priority);
  return all.filter((d) => d.removed).length;
}

type Rule = CSSRule & { style?: CSSStyleDeclaration; keyText?: string; readonly cssRules?: CSSRuleList; insertRule?(rule: string, at: number): number; appendRule?(rule: string): void; deleteRule?(at: number | string): void };
/** The rules with a style of their own or other rules in them that are kept. Any other (a font, @import, @property) isn't. */
const KEPT = ["CSSStyleRule", "CSSKeyframeRule", "CSSMediaRule", "CSSSupportsRule", "CSSLayerBlockRule", "CSSContainerRule", "CSSKeyframesRule"];
/** Rules inside rules: no email needs more, and the stack has an end. */
const DEEPEST = 12;

/** An empty rule at the end of `parent`, if this browser knows it by this head. */
function emptyRule(parent: Rule | CSSStyleSheet, head: string): { rule?: Rule; known: boolean } {
  const rules = parent.cssRules;
  if (!rules) return { known: false };
  const before = rules.length;
  try {
    if ("appendRule" in parent) parent.appendRule!(`${head}{}`);
    else parent.insertRule!(`${head}{}`, before);
  } catch {
    // Not a rule here.
  }
  if (rules.length === before) return { known: false };
  const rule = rules[rules.length - 1] as Rule;
  if (KEPT.includes(rule.constructor.name) && !rule.style?.length && !rule.cssRules?.length) return { rule, known: true };
  (parent as Rule).deleteRule!(rule.keyText ?? before);
  return { known: true };
}

/** Puts what is in `css` into an empty sheet or rule; answers how much could have fetched and is left out. */
function quietRules(parent: Rule | CSSStyleSheet, css: string, depth = 0, styled = false): number {
  let removed = 0;
  const declarations: string[] = [];
  // In a @media inside a rule, declarations stand alone, too.
  const own = "style" in parent;
  for (const { head, block } of pieces(css)) {
    if (block === undefined) {
      if (own || styled) declarations.push(head);
      // What stands alone among rules is @import, or names no address.
      else if (head.includes("@") && (fetches(head) || /@import/i.test(head))) removed++;
      continue;
    }
    const { rule, known } = depth < DEEPEST ? emptyRule(parent, head) : { known: true };
    if (rule) removed += quietRules(rule, block, depth + 1, own || styled);
    else if (known && fetches(block)) removed++;
  }
  const style = declarations.length ? (own ? parent.style : emptyRule(parent, "&").rule?.style) : undefined;
  return removed + (style ? quietStyle(style, declarations) : 0);
}

export interface SafeMail {
  body: DocumentFragment;
  /** Its styles, for the shadow root the body goes into. */
  sheets: CSSStyleSheet[];
  /** Remote images (and CSS fetches) that were taken out. */
  blocked: number;
}

/** Undefined for one with no body of its own (frames): there is nothing of it to show. */
export function safeMailHtml(raw: string): SafeMail | undefined {
  const frag = DOMPurify.sanitize(raw, {
    FORCE_BODY: true,
    WHOLE_DOCUMENT: false,
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS,
    FORBID_ATTR,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    ADD_TAGS: ["style"],
  }) as DocumentFragment | null;
  if (!frag) return undefined;
  plainRuby(frag);
  let blocked = 0;
  for (const img of [...frag.querySelectorAll("img")]) {
    const src = img.getAttribute("src") ?? "";
    // Any source that isn't an inline data: image goes.
    if (!DATA_IMAGE.test(src)) {
      blocked++;
      img.remove();
    }
  }
  for (const el of frag.querySelectorAll<HTMLElement>("[style]")) {
    const css = el.getAttribute("style")!;
    el.removeAttribute("style");
    blocked += quietStyle(el.style, pieces(css).map((p) => (p.block === undefined ? p.head : "")));
  }
  const sheets: CSSStyleSheet[] = [];
  for (const style of [...frag.querySelectorAll("style")]) {
    const sheet = new CSSStyleSheet({ media: style.media });
    blocked += quietRules(sheet, style.textContent ?? "");
    sheets.push(sheet);
    style.remove();
  }
  for (const a of [...frag.querySelectorAll("a, area")]) {
    const href = a.getAttribute("href") ?? "";
    if (SAFE_LINK.test(href.trim())) {
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
    } else a.removeAttribute("href");
  }
  return { body: frag, sheets, blocked };
}
