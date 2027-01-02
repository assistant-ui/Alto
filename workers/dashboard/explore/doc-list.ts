// Only the index travels with Explore. An article comes from the initial HTML or its chapter.
import type { MouseEvent } from "react";

export const SECTIONS = {
  use: { title: "Using Alto", icon: "book-open-01" },
  build: { title: "Building apps", icon: "computer-terminal-01" },
  examples: { title: "Examples", icon: "browser" },
  api: { title: "Reference", icon: "layers-01" },
};

export type Category = keyof typeof SECTIONS;
export interface Doc {
  slug: string;
  category: Category;
  group: string;
  title: string;
  summary: string;
  minutes: number;
  headings: { id: string; title: string; level: number }[];
  download?: string;
}

/** The index follows the same reading order in all three formats. */
export function sections(pages: Doc[]) {
  return (Object.keys(SECTIONS) as Category[]).map((key) => {
    const items = pages.filter((p) => p.category === key);
    const groups = new Map<string, Doc[]>();
    for (const doc of items) {
      if (!groups.has(doc.group)) groups.set(doc.group, []);
      groups.get(doc.group)!.push(doc);
    }
    return { key, ...SECTIONS[key], items, groups: [...groups] };
  });
}

// Use the same groups as the sidebar. All the short example pages fit in one chapter.
export const chapterOf = (doc: Doc) => doc.category === "examples" ? "examples" : `${doc.category}-${doc.group.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

export const docIcon = (doc: Doc) => SECTIONS[doc.category].icon;
export const docName = (doc: Doc) => `${doc.group} · ${doc.title}`;
export const docPath = (doc: Doc) => `/docs/${doc.slug}` as const;
export const markdownPath = (doc: Pick<Doc, "slug">) => `/explore/docs/${doc.slug}.md`;

/** Every page's words as Farm.js Mini takes them, which the worker reads (../worker/docs.ts). */
export const PAGES_FILE = "/explore/docs/pages.json";

/** A modified click belongs to the browser. */
export const plainPress = (e: MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

export function toHeading(hash: string, from = document.activeElement) {
  if (!hash) return;
  let id: string;
  try {
    id = decodeURIComponent(hash.slice(1));
  } catch {
    return;
  }
  const target = document.getElementById(id);
  target?.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
  if (!target?.closest(".ex-docs")) return;
  // A link can open a chapter that takes a while to load. Leave focus in search or another panel the reader opened meanwhile.
  const active = document.activeElement;
  if (active === document.body || (active === from && active?.closest(".ex-docs") && !active.closest("dialog"))) {
    target.focus({ preventScroll: true });
  }
}
