/**
 * The one sanitizer for every bit of HTML the page shows: the PR body GitHub rendered, and the summary, which a model
 * wrote from untrusted PR content. Pure (takes the DOMPurify instance), so Node can test it.
 *
 * - No style attributes or tags, and no class or id (the app's own utility classes could position it): an injected
 *   page can't overlay the app or hide text. The .md styles in index.css need neither.
 * - Images and media only from GitHub (where PR attachments and camo-proxied images live) or data: images. Anything
 *   else is dropped, so a summary can't make the viewer's browser call another host with what it read.
 * - Links open in a new tab, without the opener.
 */
import type { DOMPurify } from "dompurify";

/** Where GitHub keeps what PR bodies show: attachments, camo (its image proxy, signed URLs only), avatars. */
const MEDIA_HOSTS = new Set(["camo.githubusercontent.com", "private-user-images.githubusercontent.com", "user-images.githubusercontent.com", "avatars.githubusercontent.com"]);
/** The media elements ALLOWED_TAGS keeps: each one's src must pass allowedMedia. */
const MEDIA_TAGS = new Set(["IMG", "VIDEO"]);

/** Whether an image or media src may load: https from GitHub's media hosts, or a data: image. */
export function allowedMedia(src: string | null): boolean {
  if (!src) return false;
  const s = src.trim();
  if (/^data:image\/(png|gif|jpeg|webp);/i.test(s)) return true;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
  return MEDIA_HOSTS.has(u.hostname) || (u.hostname === "github.com" && u.pathname.startsWith("/user-attachments/"));
}

/**
 * What the page keeps, by allowlist (changed here from pr-summary's blocklist): Markdown's and GitHub's text elements,
 * images and videos (their src checked by allowedMedia), and task list checkboxes. Nothing else that loads a URL or
 * submits (input type=image, form actions, srcset, poster, picture sources) gets through.
 */
const ALLOWED_TAGS = [
  "a", "abbr", "b", "blockquote", "br", "caption", "code", "dd", "del", "details", "div", "dl", "dt", "em", "figcaption",
  "figure", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img", "input", "ins", "kbd", "li", "mark", "ol", "p", "pre", "q",
  "s", "samp", "small", "span", "strike", "strong", "sub", "summary", "sup", "table", "tbody", "td", "tfoot", "th", "thead",
  "tr", "tt", "u", "ul", "var", "video",
];
const ALLOWED_ATTR = ["href", "src", "alt", "title", "width", "height", "align", "colspan", "rowspan", "start", "type", "checked", "disabled", "open", "controls", "lang", "dir", "target", "rel"];

export function sanitizer(purify: DOMPurify): (html: string) => string {
  purify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A" && node.getAttribute("href")) {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer");
    } else node.removeAttribute("href");
    // A checkbox, shown only: any other input goes.
    if (node.tagName === "INPUT") {
      if (node.getAttribute("type") !== "checkbox") return node.remove();
      node.setAttribute("disabled", "");
    } else if (node.tagName !== "OL") node.removeAttribute("type");
    if (MEDIA_TAGS.has(node.tagName)) {
      if (node.hasAttribute("src") && !allowedMedia(node.getAttribute("src"))) node.remove();
    } else node.removeAttribute("src");
  });
  return (html) => purify.sanitize(html, { ALLOWED_TAGS, ALLOWED_ATTR, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false });
}
