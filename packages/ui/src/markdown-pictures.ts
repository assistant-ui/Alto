// The pictures written into a text (data:image/png;base64,…), taken out of it while marked reads it: its patterns run out
// of room over a very long address in Safari, which then shows the letters. A text is short or long without them, too.
import { HTML_MAX } from "./markdown-limits";

const DATA = /(data:image\/[a-z]+;base64,)([a-z\d+/=]{500,})/gi;

/**
 * `text`: the source with a short name in place of each one's letters. `back` puts them into the HTML made of it, before
 * it is cleaned; into each part of it, if there are several. Undefined where that comes to more than a page draws, all
 * parts together: one picture may be used any number of times.
 */
export function withoutPictures(source: string): { text: string; back: (html: string) => string | undefined } {
  const pictures: string[] = [];
  // Nobody can have written it: it is another each time.
  const name = `picture${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(36).padStart(2, "0")).join("")}n`;
  const text = source.replace(DATA, (_, type: string, data: string) => `${type}${name}${pictures.push(data) - 1}z`);
  const named = new RegExp(`${name}(\\d+)z`, "g");
  let left = HTML_MAX;
  return {
    text,
    back(html) {
      left -= html.length;
      if (pictures.length) for (const [, n] of html.matchAll(named)) if ((left -= pictures[Number(n)]?.length ?? 0) < 0) break;
      if (left < 0) return undefined;
      return pictures.length ? html.replace(named, (whole, n: string) => pictures[Number(n)] ?? whole) : html;
    },
  };
}
