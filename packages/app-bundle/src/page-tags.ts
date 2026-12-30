// A page's tags, read the way a pack needs them: which tags there are, and which files of the bundle they load. Text
// that only looks like a tag (in a comment, inside a script or a style, escaped sample code) is none. Not a parser:
// enough for what a pack says of a page, never for what a browser does with one.

/** A tag of a page: its name in lower case, its attributes as written, and for a script or a style its text. */
export interface PageTag {
  name: string;
  attributes: string;
  text?: string;
}

/** A script, a style and the like hold text, not tags, up to their own end (one never closed goes to the page's end, as in a browser); any other tag is its opening. */
const TAG = /<(script|style|textarea|title)\b([^<>]*)>([^]*?)(?:<\/\1\s*>|$)|<([a-z][a-z0-9-]*)\b([^<>]*)>/gi;

/** The tags of `html`, in order, without those in comments. */
export function pageTags(html: string): PageTag[] {
  return [...html.replace(/<!--[^]*?(?:-->|$)/g, "").matchAll(TAG)].map((m) => (m[1] ? { name: m[1].toLowerCase(), attributes: m[2]!, text: m[3]! } : { name: m[4]!.toLowerCase(), attributes: m[5]! }));
}

/** An attribute's value in a tag's attributes, as written; undefined when it has none. */
export function attribute(attributes: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attributes);
  return m ? (m[1] ?? m[2] ?? m[3]) : undefined;
}

/** Which attribute of a tag names a file the page loads. A link's is told by its rel; the href of an <a> is where a person may go, not a file the page loads. */
const LOADS: Record<string, string[]> = { script: ["src"], img: ["src"], source: ["src"], audio: ["src"], video: ["src", "poster"], track: ["src"], iframe: ["src"], embed: ["src"], object: ["data"] };
const LINK_LOADS = /^(?:stylesheet|modulepreload|preload|icon|apple-touch-icon|manifest)$/i;

/**
 * The files of the bundle that the tags of the page at `at` (its path in the bundle) load, as paths without the first
 * "/". `needed`: the page isn't itself without it, a script or a stylesheet; a picture or an icon that is missing
 * leaves the page working.
 */
export function pageLoads(html: string, at: string): { path: string; needed: boolean }[] {
  const loads: { path: string; needed: boolean }[] = [];
  for (const tag of pageTags(html)) {
    const rel = tag.name === "link" ? (attribute(tag.attributes, "rel") ?? "").trim().split(/\s+/) : [];
    const names = tag.name === "link" ? (rel.some((r) => LINK_LOADS.test(r)) ? ["href"] : []) : (LOADS[tag.name] ?? []);
    for (const name of names) {
      const ref = attribute(tag.attributes, name)?.trim();
      if (!ref || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) continue;
      try {
        loads.push({ path: decodeURIComponent(new URL(ref, `https://bundle.invalid${at}`).pathname).slice(1), needed: tag.name === "script" || rel.some((r) => /^stylesheet$/i.test(r)) });
      } catch {}
    }
  }
  return loads;
}
