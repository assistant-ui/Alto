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

// ---- An email's CSS, as this browser's own parser reads it: what is kept is what it understood, whatever it was written as

/** The functions a value may use. Whatever takes an address (url, image-set, src, …) isn't one, nor what a browser adds later. */
const FUNCTIONS = new Set(
  (
    "rgb rgba hsl hsla hwb lab lch oklab oklch color color-mix light-dark var env calc min max clamp round mod rem abs sign " +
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

/** The shorthands. One with a var() in it is one text, which its longhands don't tell. */
const SHORTHANDS =
  ("animation background background-position border border-block border-block-color border-block-end border-block-start border-block-style border-block-width " +
    "border-bottom border-color border-image border-inline border-inline-color border-inline-end border-inline-start border-inline-style border-inline-width " +
    "border-left border-radius border-right border-style border-top border-width column-rule columns container flex flex-flow font font-synthesis font-variant " +
    "gap grid grid-area grid-column grid-row grid-template inset inset-block inset-inline list-style margin margin-block margin-inline mask offset outline " +
    "overflow overscroll-behavior padding padding-block padding-inline place-content place-items place-self scroll-margin scroll-padding " +
    "text-decoration text-emphasis transition -webkit-mask -webkit-text-stroke").split(" ");

/** Takes out of `style` what isn't quiet; answers how much of it could have fetched. A custom property is judged here, where it is set, so a var() brings nothing else in. */
function quietStyle(style: CSSStyleDeclaration): number {
  let removed = 0;
  let unsaid = false;
  for (const name of [...style]) {
    const value = style.getPropertyValue(name);
    if (!value.trim() && !name.startsWith("--")) unsaid = true;
    else if (!quiet(value)) {
      style.removeProperty(name);
      if (fetches(value)) removed++;
    }
  }
  if (unsaid) removed += quietShorthands(style);
  // What is left is looked at once more: Chromium takes no custom property out beside an `all`.
  if (!quiet(style.cssText)) {
    if (fetches(style.cssText)) removed++;
    style.cssText = "";
  }
  return removed;
}

/** The same for the shorthands with a var() in them, whose longhands say nothing. */
function quietShorthands(style: CSSStyleDeclaration): number {
  let removed = 0;
  const texts = SHORTHANDS.map((name) => ({ name, value: style.getPropertyValue(name), priority: style.getPropertyPriority(name) })).filter(({ value }) => /(?:var|env)\(/i.test(value));
  // One that a later longhand changed in part has no text any more, and goes.
  for (const name of [...style]) if (!name.startsWith("--") && !style.getPropertyValue(name).trim()) style.removeProperty(name);
  for (const { name, value, priority } of texts) {
    if (quiet(value)) style.setProperty(name, value, priority);
    else if (fetches(value)) removed++;
  }
  return removed;
}

type Rules = { readonly cssRules: CSSRuleList; deleteRule?(at: number | string): void };
/** The rules with a style of their own, and the ones that hold others. Any other (a font, @import, @property) goes. */
const STYLED = ["CSSStyleRule", "CSSKeyframeRule", "CSSNestedDeclarations"];
const HOLDERS = ["CSSMediaRule", "CSSSupportsRule", "CSSLayerBlockRule", "CSSContainerRule", "CSSKeyframesRule"];

function quietRules(rules: Rules): number {
  let removed = 0;
  for (let i = rules.cssRules.length - 1; i >= 0; i--) {
    const rule = rules.cssRules[i]!;
    const kind = rule.constructor.name;
    const styled = STYLED.includes(kind);
    if (styled) removed += quietStyle((rule as CSSStyleRule).style);
    if (!styled && !HOLDERS.includes(kind)) {
      if (fetches(rule.cssText)) removed++;
      rules.deleteRule!(i);
    } else if ("cssRules" in rule) removed += quietRules(rule as unknown as Rules);
  }
  return removed;
}

/** A <style> as a sheet with nothing in it that fetches. The sheet itself is used, never written out and read again. */
function quietSheet(css: string, media: string): { sheet: CSSStyleSheet; removed: number } {
  const sheet = new CSSStyleSheet({ media });
  sheet.replaceSync(css);
  // The parser leaves @import out by itself.
  return { sheet, removed: quietRules(sheet) + (css.match(/@import/gi)?.length ?? 0) };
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
    blocked += quietStyle(el.style);
    el.setAttribute("style", el.style.cssText);
  }
  const sheets: CSSStyleSheet[] = [];
  for (const style of [...frag.querySelectorAll("style")]) {
    const q = quietSheet(style.textContent ?? "", style.media);
    blocked += q.removed;
    sheets.push(q.sheet);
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
