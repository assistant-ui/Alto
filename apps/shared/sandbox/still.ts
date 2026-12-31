// HTML this app doesn't trust while it is only shown, before the person pressed Run: it draws what is in it and reaches no
// other site. A picture's address, a style or a font asks its server by itself, with whatever stands in the address, and
// tells it who looks. Artifacts' pictures have a policy of their own (public/still.html) and share `unconnected`.
import { wholeLetters } from "alto-ui/save-name";
import { wholeCharacters } from "../../../packages/protocol/src/file-names";

/** What it may load: only what is written in it, and the app's own fonts, which the styles around it name. */
const policy = () => `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data: blob: ${location.origin}">`;

/** HTML without what no policy stops: Safari's connection for a <link>, also in a frame's srcdoc, and Chrome's look-ups of the names in links. */
export const unconnected = (html: string) =>
  html
    .replace(/<link(?=[\s/>])/gi, "<meta")
    .replace(/srcdoc(?=\s*=)/gi, "data-srcdoc")
    .replace(/^(\s*<!doctype[^>]*>)?/i, '$1<meta http-equiv="x-dns-prefetch-control" content="off">');

/** A picture from another site until then: an empty frame with what it says of itself (its alt), not a browser's sign for a broken one. */
const waits = (html: string) =>
  html.replace(/<img\b[^>]*?\ssrc(?:set)?\s*=\s*(?:["']\s*)?(?:https?:)?\/\/[^>]*>/gi, (img) => {
    const alt = wholeCharacters(wholeLetters(/\salt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(img)?.slice(1).find((v) => v !== undefined) ?? "", 80)).replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+);)/g, "&amp;").replace(/</g, "&lt;");
    const words = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.max(48, 20 + alt.length * 7)}" height="32"><text x="10" y="20" font-family="system-ui" font-size="13" fill="#888">${alt}</text></svg>`;
    return img.replace(/\ssrc(?:set)?(?=\s*=)/gi, " data-later").replace(/^<img/i, `<img src="data:image/svg+xml,${encodeURIComponent(words)}"`);
  });
const LOOK = "<style>img[data-later] { box-sizing: border-box; object-fit: scale-down; border: 1px solid color-mix(in srgb, currentColor 18%, transparent); border-radius: 8px; }</style>";

/** The HTML as it is shown. The policy comes first: it holds for what stands after it. Whatever goes wrong here, a box says that Run shows it, and the page around it stays. */
export function stillOf(html: string): string {
  try {
    return policy() + LOOK + waits(unconnected(html));
  } catch {
    return `<p style="margin: 24px; font: 14px/20px system-ui, sans-serif; opacity: 0.6">Press Run to see it</p>`;
  }
}

/** Whether something in it may show only as it runs: a script, a page inside it, or an address `namesOthers` doesn't read. */
export const needsRun = (html: string) => /<(?:script|iframe|frame|object|embed|base)[\s/>]|\bsrcset\b|\bimage-set\(/i.test(html);

/** What is said beside HTML that names something on another site. */
export const LATER = "Content from other sites loads after Run";
/** Whether it names a picture, a style, a font or a frame on another site, which loads only as it runs. For words on the page alone: what is let through is the policy's. */
export const namesOthers = (html: string) => /\b(?:src|srcset|poster|background|data)\s*=\s*(?:["']\s*)?(?:https?:)?\/\/|<(?:link|image|use)\b[^>]*\bhref\s*=\s*(?:["']\s*)?(?:https?:)?\/\/|url\(\s*(?:["']\s*)?(?:https?:)?\/\/|@import\s+["'](?:https?:)?\/\//i.test(html);
