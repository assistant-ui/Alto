// An email's HTML made safe to show: its styles taken out unread, DOMPurify in this browser's own parser, then a pass
// that keeps nothing able to reach out. Shown in a shadow root as these nodes, never parsed again, so the email's styles stay inside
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

const FORBID_TAGS = ["form", "input", "button", "textarea", "select", "option", "iframe", "frame", "frameset", "object", "embed", "script", "noscript", "meta", "link", "base", "svg", "math", "video", "audio", "source", "track", "template", "style", "portal", "dialog", "picture"];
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
//
// The browser's CSS parser gets no more of an email's text at once than one declaration or a rule's head, and none with
// more than MOST_BRACKETS: Chromium's and WebKit's tab ends over a nest deep enough.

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
const INLINE_IMAGE = /url\(\s*(?:(["'])data:image\/(?:png|jpe?g|gif|webp|bmp|avif);base64,[a-z0-9+/=%\s]*\1\s*|data:image\/(?:png|jpe?g|gif|webp|bmp|avif);base64,[a-z0-9+/=%\s]*)\)/gi;

/** Whether a value fetches nothing: no function but those above, and inline images. One the browser itself writes with a backslash could hide a name. */
function quiet(value: string): boolean {
  const rest = value.replace(INLINE_IMAGE, " ");
  return !rest.includes("\\") && [...rest.matchAll(/([^\s(),;:'"/*+]+)(\(?)/g)].every(([, name, open]) => !open || FUNCTIONS.has(name!.toLowerCase()));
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

/** More than anything meant has. All count, in a string or a comment too, so nothing hides one. */
const MOST_BRACKETS = 500;
function tooDeep(text: string): boolean {
  let open = 0;
  for (const c of text) if ((c === "(" || c === "[" || c === "{") && ++open > MOST_BRACKETS) return true;
  return false;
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
      if (c === "{" && !closers.length && (!css.startsWith("--", first) || css.startsWith("-->", first))) open = i;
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
  if (tooDeep(text)) return { said: [], removed: fetches(text) };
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
/** Rules inside rules: no email needs more, and quietRules calls itself for each. */
const DEEPEST = 12;

/** An empty rule at the end of `parent`, if this browser knows it by this head. */
function emptyRule(parent: Rule | CSSStyleSheet, head: string): { rule?: Rule; known: boolean } {
  if (tooDeep(head)) return { known: true };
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

/** An empty style at the end of `parent`, for declarations that stand alone there: after a rule, or in a @media inside one. */
function looseStyle(parent: Rule): CSSStyleDeclaration | undefined {
  const at = parent.cssRules?.length ?? 0;
  try {
    parent.insertRule!("top:0", at);
    const { style } = parent.cssRules![at] as Rule;
    style!.cssText = "";
    return style;
  } catch {
    // A browser that has no such rule: one of its own, which can't say all of it (::before).
    return emptyRule(parent, "&").rule?.style;
  }
}

/** Where a rule's head begins. A sheet may stand in an HTML comment, whose ends CSS reads past between its rules. */
function begins(head: string): number {
  let i = 0;
  for (;;) {
    if (head.startsWith("<!--", i)) i += 4;
    else if (head.startsWith("-->", i)) i += 3;
    else if (head.startsWith("/*", i)) i = after(head, i);
    else if (i < head.length && !head[i]!.trim()) i++;
    else return i;
  }
}

/** Puts what is in `css` into an empty sheet or rule; answers how much could have fetched and is left out. */
function quietRules(parent: Rule | CSSStyleSheet, css: string, depth = 0, inStyle = false): number {
  let removed = 0;
  let own = "style" in parent ? parent.style : undefined;
  const styled = inStyle || !!own;
  let declarations: string[] = [];
  /** What stands before a rule goes before it. */
  const put = () => {
    if (!declarations.some((d) => d.trim())) return;
    const style = own ?? looseStyle(parent as Rule);
    if (style) removed += quietStyle(style, declarations);
    own = undefined;
    declarations = [];
  };
  for (const { head, block } of pieces(css)) {
    inTime();
    if (block === undefined) {
      if (styled) declarations.push(head);
      // What stands alone among rules is @import, or names no address.
      else if (head.includes("@") && (fetches(head) || /@import/i.test(head))) removed++;
      continue;
    }
    put();
    const { rule, known } = depth < DEEPEST ? emptyRule(parent, depth ? head : head.slice(begins(head))) : { known: true };
    if (rule) {
      own = undefined;
      removed += quietRules(rule, block, depth + 1, styled);
    } else if (known && fetches(block)) removed++;
  }
  put();
  return removed;
}

export interface SafeMail {
  body: DocumentFragment;
  /** Its styles, for the shadow root the body goes into. */
  sheets: CSSStyleSheet[];
  /** Remote images (and CSS fetches) that were taken out. */
  blocked: number;
}

/** A word no email can know, before "style=" and "media=" while its HTML is read, and in the name beside an element for its place in `styles`. */
const HIDE = `x${crypto.randomUUID()}-`;
const STYLE_AT = `data-${HIDE}at`;

/** Longer than a real email takes for any step (reading, DOMPurify, its sheets), and deeper than any goes (Chromium's parser stops at 512): what follows would hang or end the tab. */
const MOST_MS = 2000;
let until = 0;
class TooLong extends Error {}
const inTime = () => {
  if (performance.now() > until) throw new TooLong();
};
DOMPurify.addHook("uponSanitizeElement", (node, { tagName, allowedTags }) => {
  inTime();
  // What DOMPurify takes out leaves its children, one by one, and WebKit counts them again for each: no step ends in time.
  if ((!allowedTags[tagName] || FORBID_TAGS.includes(tagName)) && node.childNodes.length > 10_000) throw new TooLong();
});
const DEEPEST_HTML = 500;
const MOST_TEMPLATES = 1000;
/** WebKit's tab ends over half a million elements open at once. */
const MOST_TAGS = 300_000;

const shown = (text: string) => text.replaceAll(HIDE, "");

function isDeep(root: Node): boolean {
  const at = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  for (let depth = 0; ; ) {
    if (at.firstChild()) {
      if (++depth > DEEPEST_HTML) return true;
      continue;
    }
    while (!at.nextSibling()) {
      if (!at.parentNode()) return false;
      depth--;
    }
  }
}

/**
 * The same of the elements still open, which is cheap enough to ask often: each is the last in its parent, or the one
 * just before a table it was found in. Some it looks at are closed, so it stops at no answer: isDeep has the last word.
 */
function isOpenDeep(root: DocumentFragment): boolean {
  const todo = [{ el: root.lastElementChild, depth: 1, last: true }];
  for (let seen = 0; todo.length && seen < 5000; seen++) {
    const { el, depth, last } = todo.pop()!;
    if (!el) continue;
    if (depth > DEEPEST_HTML) return true;
    if (last && el.localName === "table") todo.push({ el: el.previousElementSibling, depth, last: false });
    todo.push({ el: el.lastElementChild, depth: depth + 1, last: true });
  }
  return false;
}

/**
 * An email's HTML as this browser reads it, and its styles beside it, unread: in a <template> a browser parses no
 * <style>, and style and media attributes go in by other names; where "style=" was no attribute, HIDE is taken out
 * again. In steps, as tags left open cost more with each one. Undefined for one that goes too deep, or gets out of the
 * template.
 */
function readHtml(raw: string) {
  const page = document.implementation.createHTMLDocument("");
  page.open();
  page.write("<!doctype html><body><template>");
  const { body } = page;
  const html = page.querySelector("template")!.content;
  let templates = 0;
  let open = 0;
  const text = raw
    // Its own templates stay what they are, so that what is hidden in them goes as they do. An end with no start would
    // end this one, and none becomes a shadow root: of two attributes of a name, the first counts.
    .replace(/<(\/?)template(?=[\s/>])/gi, (tag, end: string) => {
      if (!end) return templates++, open++, `${tag} shadowrootmode=""`;
      return open ? (open--, tag) : "</x-template";
    })
    // A form answers by the names of its fields, not with its own methods. It isn't kept, so any other name will do.
    .replace(/<(\/?)form/gi, "<$1x-form")
    .replace(/(?<=[\s/"'])(?:style|media)(?=\s*=)/gi, `${HIDE}$&`);
  // One in another is one more call for the browser as they go.
  if (templates > MOST_TEMPLATES) return undefined;
  let tags = 0;
  for (const _ of text.matchAll(/<[a-z]/gi)) if (++tags > MOST_TAGS) return undefined;
  for (let i = 0; i < text.length; ) {
    // So short that styles which got out of the template (an end counted for a start in a comment) are no deep nest yet.
    let end = i + 4096;
    if (/[\ud800-\udbff\r]/.test(text[end - 1] ?? "")) end++;
    page.write(text.slice(i, end));
    i = end;
    if (body.childNodes.length > 1 || isOpenDeep(html)) return undefined;
    inTime();
  }
  page.close();
  if (isDeep(html)) return undefined;
  for (const hidden of html.querySelectorAll("template")) hidden.remove();
  const sheets = [...html.querySelectorAll("style")].map((el) => {
    el.remove();
    return { css: shown(el.textContent), media: shown(el.getAttribute(`${HIDE}media`) ?? "") };
  });
  const styles: string[] = [];
  for (const el of html.querySelectorAll("*")) {
    for (const attribute of [...el.attributes]) {
      const { name, value } = attribute;
      if (name === `${HIDE}style`) {
        el.removeAttributeNode(attribute);
        el.setAttribute(STYLE_AT, String(styles.push(shown(value)) - 1));
      } else if (value.includes(HIDE)) attribute.value = shown(value);
    }
  }
  const words = document.createTreeWalker(html, NodeFilter.SHOW_TEXT);
  while (words.nextNode()) if (words.currentNode.nodeValue!.includes(HIDE)) words.currentNode.nodeValue = shown(words.currentNode.nodeValue!);
  return { html, sheets, styles };
}

/** An email no browser should draw: it would hang or end the tab. `words`: what it says, as far as that is cheap to tell. */
export interface TooMuch {
  tooMuch: true;
  words: string;
}

/** What stands in these is no word of the email. */
const SILENT = /^(?:style|script|title|template|noscript|noembed|noframes|iframe|svg|math)$/i;
const LINES = /^(?:p|div|br|tr|li|ul|ol|table|blockquote|h[1-6]|hr|pre)$/i;
const MOST_WORDS = 100_000;

/** An email's words with no parser that could hang: its tags cut out, one after another. */
function wordsOf(raw: string): string {
  let out = "";
  let line = true;
  for (let i = 0; i < raw.length && out.length < MOST_WORDS; ) {
    const lt = raw.indexOf("<", i);
    const end = lt < 0 ? raw.length : lt;
    for (const word of raw.slice(i, Math.min(end, i + MOST_WORDS)).split(/[ \t\r\n\f]+/)) if (word) (out += (line ? "" : " ") + word), (line = false);
    if (lt < 0) break;
    const tag = /^<\/?([a-z][a-z0-9]*)/i.exec(raw.slice(lt, lt + 20));
    const close = raw.startsWith("<!--", lt) ? "-->" : ">";
    let from = lt + 1;
    if (tag && raw[lt + 1] !== "/" && SILENT.test(tag[1]!)) {
      const over = new RegExp(`</${tag[1]}`, "gi");
      over.lastIndex = lt;
      from = over.exec(raw)?.index ?? raw.length;
    } else if (!tag && !/[!?/]/.test(raw[lt + 1] ?? "")) {
      // Not a tag: a word such as <3.
      out += line ? "<" : " <";
      line = true;
      i = lt + 1;
      continue;
    }
    const at = raw.indexOf(close, from);
    if (at < 0) break;
    i = at + close.length;
    if (tag && LINES.test(tag[1]!) && !line) (out += "\n"), (line = true);
  }
  // A text area takes what it is given as words, and reads &amp; for &.
  const area = document.createElement("textarea");
  area.innerHTML = out.slice(0, MOST_WORDS).replaceAll("<", "&lt;");
  return area.value.trim();
}

/** Undefined for one with no body of its own (frames): there is nothing of it to show. */
export function safeMailHtml(raw: string): SafeMail | TooMuch | undefined {
  let read: ReturnType<typeof readHtml>;
  let frag: DocumentFragment;
  try {
    until = performance.now() + MOST_MS;
    read = readHtml(raw);
    if (!read) return { tooMuch: true, words: wordsOf(raw) };
    until = performance.now() + MOST_MS;
    frag = DOMPurify.sanitize(read.html, {
      WHOLE_DOCUMENT: false,
      RETURN_DOM_FRAGMENT: true,
      FORBID_TAGS,
      FORBID_ATTR,
      ALLOW_UNKNOWN_PROTOCOLS: false,
    }) as DocumentFragment;
  } catch (e) {
    if (e instanceof TooLong) return { tooMuch: true, words: wordsOf(raw) };
    throw e;
  }
  if (/<frameset/i.test(raw) && !frag.textContent.trim()) return undefined;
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
  for (const el of frag.querySelectorAll<HTMLElement>(`[${STYLE_AT}]`)) {
    const css = read.styles[Number(el.getAttribute(STYLE_AT))]!;
    el.removeAttribute(STYLE_AT);
    blocked += quietStyle(el.style, pieces(css).map((p) => (p.block === undefined ? p.head : "")));
  }
  until = performance.now() + MOST_MS;
  const sheets = read.sheets.map(({ css, media }) => {
    const sheet = () => new CSSStyleSheet({ media: tooDeep(media) ? "not all" : media });
    const quiet = sheet();
    try {
      blocked += quietRules(quiet, css);
      return quiet;
    } catch (e) {
      if (!(e instanceof TooLong)) throw e;
      if (fetches(css)) blocked++;
      return sheet();
    }
  });
  for (const a of [...frag.querySelectorAll("a, area")]) {
    const href = a.getAttribute("href") ?? "";
    if (SAFE_LINK.test(href.trim())) {
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
    } else a.removeAttribute("href");
  }
  return { body: frag, sheets, blocked };
}
