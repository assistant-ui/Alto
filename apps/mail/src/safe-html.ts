// An email's HTML made safe to show: DOMPurify in this browser's own parser, then a pass that keeps nothing able to
// reach out. Shown in a shadow root (main.tsx) as these nodes, never parsed again, so the email's styles stay inside
// it and a style's text never becomes markup. Besides this, the page's own CSP (vite.config.ts: scripts from the app
// only, styles, images and fonts from the app or inline or data: only) stops what might be left.
//
// - No scripts, frames, objects, forms or inputs, meta, link or base, SVG or MathML, media.
// - Remote images never load: an <img> keeps only a data: source (inline images); every other one goes, counted.
// - CSS stays (newsletters need it) but can't import or fetch: @import and url(…) that isn't data: are taken out.
// - No <ruby>: its words stay, a reading in parentheses.
// - Links (and image map areas) open outside the app (http, https, mailto only), without the app as referrer.
import { plainRuby } from "alto-ui/plain-ruby";
import DOMPurify from "dompurify";

const FORBID_TAGS = ["form", "input", "button", "textarea", "select", "option", "iframe", "frame", "frameset", "object", "embed", "script", "noscript", "meta", "link", "base", "svg", "math", "video", "audio", "source", "track", "template", "portal", "dialog", "picture"];
const FORBID_ATTR = ["srcset", "formaction", "action", "background", "ping", "poster", "xlink:href", "lowsrc", "dynsrc"];
const DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp|bmp|avif);base64,/i;
const SAFE_LINK = /^(https?:|mailto:)/i;

/** CSS with nothing that fetches: url()s other than data: images and @import gone. */
export function quietCss(css: string): { css: string; removed: number } {
  let removed = 0;
  const out = css
    .replace(/@import[^;]*;?/gi, () => (removed++, ""))
    .replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (whole, _q: string, url: string) => (DATA_IMAGE.test(url.trim()) ? whole : (removed++, "none")))
    .replace(/expression\s*\(|behavior\s*:|-moz-binding\s*:|javascript\s*:/gi, "x(");
  return { css: out, removed };
}

export interface SafeMail {
  body: DocumentFragment;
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
  for (const el of [...frag.querySelectorAll("[style]")]) {
    const q = quietCss(el.getAttribute("style") ?? "");
    blocked += q.removed;
    el.setAttribute("style", q.css);
  }
  for (const style of [...frag.querySelectorAll("style")]) {
    const q = quietCss(style.textContent ?? "");
    blocked += q.removed;
    style.textContent = q.css;
  }
  for (const a of [...frag.querySelectorAll("a, area")]) {
    const href = a.getAttribute("href") ?? "";
    if (SAFE_LINK.test(href.trim())) {
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
    } else a.removeAttribute("href");
  }
  return { body: frag, blocked };
}
