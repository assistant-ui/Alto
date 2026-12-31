// A plain Markdown reader has no gallery router, script or image folder. The website, ZIPs and
// Bakeoff kit each supply a destination for an article. Code samples keep their original URLs.
import { withVersions } from "./published.ts";

const SITE = "https://alto-os.com";

export function portableMarkdown(text: string, link: (slug: string) => string): string {
  return withVersions(text).replace(
    /^```[^\n]*\n[\s\S]*?^```[ \t]*$|^<!-- (bundle|diagram:[\w-]+|(?:update|arrivals|report)-example) -->$|(!?)\[([^\]]*)\]\(([^)\s]+)\)/gm,
    (whole, feature?: string, image?: string, label?: string, href?: string) => {
      if (feature === "bundle") return `[Inspect the example bundle in your browser](${SITE}/docs/file-format#trace-a-request)`;
      if (feature) return "";
      if (!href || /^(https:\/\/|mailto:)/.test(href)) return whole;
      if (image) return `![${label}](${SITE}/explore/docs/screens/${href.split("/").pop()})`;
      if (/^#[^/]/.test(href)) return whole;
      const target = /^#\/([\w-]+)(?:\/([\w-]+))?$/.exec(href)
        ?? /^(?:\.\.\/)?(?:[\w-]+\/)?\d+-([\w-]+)\.md(?:#([\w-]+))?$/.exec(href);
      // A path into an example’s source only works inside the gallery.
      if (!target) return label ?? whole;
      return `[${label}](${link(target[1]!)}${target[2] ? "#" + target[2] : ""})`;
    },
  );
}
