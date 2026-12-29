// How a Docs page (gallery/docs.tsx) is named: its route from its file, and a heading's id. Plain, so a Node script
// (scripts/api-coverage.ts, which checks links to the pages) reads them as the page does.

/** A page's file, relative to gallery/docs or gallery/api: [<nn>-<folder>/]<nn>-<slug>.md, its slug its route (#/<slug>). */
export const PAGE_FILE = /^(?:([\w-]+)\/)?\d+-([\w-]+)\.md$/;

export function docTitle(source: string, file: string): string {
  const title = /^# (.+)$/m.exec(source)?.[1];
  if (!title) throw new Error(`docs: ${file} has no "# " title`);
  return title;
}

/** The SDK and shell source link to frame-protocol.md by its original path. Order it with the platform pages. */
export function apiPagePath(file: string) {
  return file === "frame-protocol.md" ? "06-platform/02-frame-protocol.md" : file;
}

/** Pages under the name they had before, which links out there still have: to the one they have now. */
const RENAMED: Readonly<Record<string, string>> = {
  alpha: "developer-preview",
  "host-api": "shell-api",
  "host-loader": "shell-loader",
  "host-services": "shell-services",
  "host-options": "embed-options",
};
export const slugNow = (slug: string): string => (Object.hasOwn(RENAMED, slug) ? RENAMED[slug]! : slug);

export const REFERENCE_SLUG = "spec";

/** Legacy slugs mapped to heading IDs on #/spec. */
export const REFERENCE_LEGACY_SLUGS: Readonly<Record<string, string>> = {
  reference: "",
  "api-reference": "",
  "web-shim-origins": "origins",
};

/** A heading's id, from its rendered HTML: its text, lowercased, with runs of anything else as one hyphen. */
export const headingId = (html: string) =>
  html
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z#0-9]+;/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** In narrow tables, wrap at punctuation and between the words of names like
 * measureContextUsage. The break points add no characters to copies or search. */
export const breakableCode = (html: string) =>
  html.replace(/<table>.*?<\/table>/gs, (table) =>
    table.replace(/<code>([^<]*)<\/code>/g, (_, code: string) => {
      const parts = code.replace(/[.:/,(]+(?=[\w{&])/g, "$&<wbr>");
      return `<code>${code.length < 12 ? parts : parts.replace(/([a-z\d])(?=[A-Z])/g, "$1<wbr>")}</code>`;
    }),
  );
