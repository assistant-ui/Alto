// The guides, API reference and sandbox specification. Explore reads the same Markdown.
import { useEffect, useLayoutEffect, useState, type ComponentType } from "react";
import { apiPagePath, REFERENCE_SLUG } from "./doc-names.ts";
import { guides, iconName, mapPages, render, type DocAssets } from "./doc-pages.ts";
import { goToPlace } from "./arrival.ts";
import { ArticleBody } from "./article.tsx";
import { examples } from "./examples.ts";
import { DownloadProject, useDownload } from "./download.tsx";
import { starters, timetable } from "./published.ts";
import { ReferencePage } from "./reference.tsx";

export type DocSection = "concepts" | "examples" | "api" | "spec";

export const SECTIONS: readonly { id: DocSection; label: string }[] = [
  { id: "concepts", label: "Guides" },
  { id: "examples", label: "Examples" },
  { id: "api", label: "API reference" },
  { id: "spec", label: "Specification" },
];

export interface DocPage {
  slug: string;
  title: string;
  section: Exclude<DocSection, "examples">;
  /** Its folder in the sidebar ("Essays"), or none for a top-level page. */
  group?: string;
  /** `section`: the id of the heading the route names, scrolled to. */
  Page: ComponentType<{ section?: string }>;
}

interface Article {
  title: string;
  read: () => Promise<string>;
}

const conceptSources = import.meta.glob<Article>("./docs/**/*.md", { query: "?article", import: "default", eager: true });
const apiSources = import.meta.glob<Article>(["./api/*/*.md", "./api/frame-protocol.md"], { query: "?article", import: "default", eager: true });
const screens = import.meta.glob<{ src: string; width: number; height: number }>("./docs/screens/*.png", { query: "?screen", import: "default", eager: true });
const diagrams = import.meta.glob<string>("./docs/*.svg", { query: "?raw", import: "default", eager: true });
const icons = import.meta.glob<string>("./icons/apps/*", { query: "?url", import: "default", eager: true });

/** The pages' diagrams and the dock's app icons, from this folder. */
const assets: DocAssets = {
  screen: (name) => screens[`./docs/screens/${name}`],
  diagram: (name) => diagrams[`./docs/${name}.svg`],
  icon: (name) => ["svg", "png", "webp"].map((ext) => icons[`./icons/apps/${iconName(name)}.${ext}`]).find(Boolean),
};

function loadMarkdownPages(sources: Record<string, Article>, prefix: string, section: "concepts" | "api"): DocPage[] {
  const own = Object.fromEntries(Object.entries(sources).map(([path, text]) => {
    const file = path.slice(prefix.length);
    return [section === "api" ? apiPagePath(file) : file, text];
  }));
  const docs = mapPages(own, (article, slugs, file) => ({
    title: article.title,
    load: async () => render(await article.read(), slugs, file, assets),
  }));
  const page = ({ slug, title, group, load }: (typeof docs.top)[number]): DocPage => {
    // Cache the rendered text across visits. Show it as soon as it's ready, including on the first visit.
    let article: Promise<string> | undefined;
    function Page({ section: heading }: { section?: string }) {
      const [html, setHtml] = useState<string>();
      const [error, setError] = useState<unknown>();
      useEffect(() => {
        let active = true;
        article ??= load();
        article.then((body) => active && setHtml(body), (err) => active && setError(err));
        return () => { active = false; };
      }, []);
      useLayoutEffect(() => {
        if (html && !goToPlace() && heading) document.getElementById(heading)?.scrollIntoView();
      }, [heading, html]);
      const pdf = useDownload(html?.includes(timetable) ? timetable : undefined);
      if (error) throw error;
      if (!html) return <p role="status">Opening {title}…</p>;
      const body = pdf ? html.replaceAll(`href="https://alto-os.com${timetable}"`, `href="${pdf}" download="Timetable.pdf"`) : html;
      return (
        <article className="doc">
          {starters.some((id) => id === slug) && <DownloadProject slug={slug} />}
          <ArticleBody html={body} />
        </article>
      );
    }
    return { slug, title, section, group, Page };
  };
  if (section === "api") return docs.grouped.map(page);
  return [...guides(docs), ...docs.grouped.filter((p) => p.file.startsWith("02-essays/"))].map(page);
}

export const CONCEPTS = loadMarkdownPages(conceptSources, "./docs/", "concepts");
export const API = loadMarkdownPages(apiSources, "./api/", "api");

export const REFERENCE_DOC: DocPage = {
  slug: REFERENCE_SLUG,
  title: "Specification",
  section: "spec",
  Page: ReferencePage,
};

export const DOCS: DocPage[] = [...CONCEPTS, ...API, REFERENCE_DOC];

// A route names one page: no two docs pages, or a doc page and an example, share a slug.
const taken = new Set<string>(examples.map((e) => e.slug));
for (const d of DOCS) {
  if (taken.has(d.slug)) throw new Error(`docs: two pages have the slug ${d.slug}`);
  taken.add(d.slug);
}
