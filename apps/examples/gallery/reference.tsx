// The single-page Alto Reference specification (#/spec) and its sticky left-hand agenda.
import { Marked } from "marked";
import { useEffect, useState } from "react";
import { goToPlace } from "./arrival.ts";
import { breakableCode, headingId, REFERENCE_SLUG } from "./doc-names.ts";
import webSandboxMd from "./api/web-sandbox.md?raw";

export interface AgendaItem {
  id: string;
  title: string;
}

export interface AgendaChapter {
  id: string;
  title: string;
  items: readonly AgendaItem[];
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function parseChapters(markdown: string): { chapters: { html: string; chapter: AgendaChapter }[] } {
  const sections = markdown.split(/(?=^## )/m).filter((s) => s.trim());
  const chapters = sections.map((section) => {
    let chapterId = "";
    let chapterTitle = "";
    const items: AgendaItem[] = [];
    const md = new Marked({
      gfm: true,
      renderer: {
        code({ text }) {
          return `<pre class="doc-code"><code>${escapeHtml(text)}</code></pre>\n`;
        },
        heading({ tokens, depth }) {
          const inner = this.parser.parseInline(tokens);
          const id = headingId(inner);
          const plain = inner.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&");
          if (depth === 2 && !chapterId) {
            chapterId = id;
            chapterTitle = plain;
          } else if (depth === 3) {
            items.push({ id, title: plain });
          }
          return `<h${depth} id="${id}">${inner}</h${depth}>\n`;
        },
      },
    });
    const html = breakableCode(md.parse(section) as string)
      .replace(/<table>/g, '<div class="doc-table"><table>')
      .replace(/<\/table>/g, "</table></div>");
    return { html, chapter: { id: chapterId, title: chapterTitle, items } };
  });
  return { chapters };
}

const webSandbox = parseChapters(webSandboxMd);

export const REFERENCE_OUTLINE: readonly AgendaChapter[] = webSandbox.chapters.map((c) => c.chapter);

const ALL_HEADING_IDS: readonly string[] = REFERENCE_OUTLINE.flatMap((c) => [c.id, ...c.items.map((i) => i.id)]);

function scrollToId(id: string, behavior: ScrollBehavior = "smooth") {
  if (!id) {
    window.scrollTo({ top: 0, behavior });
    return;
  }
  document.getElementById(id)?.scrollIntoView({ behavior, block: "start" });
}

/** Tracks which heading in Reference is currently active near the top of the viewport. */
function useActiveHeading(initial?: string): string {
  const [active, setActive] = useState(() => initial || ALL_HEADING_IDS[0]);
  useEffect(() => {
    if (initial) setActive(initial);
  }, [initial]);
  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const threshold = 130;
      let current = ALL_HEADING_IDS[0];
      for (const id of ALL_HEADING_IDS) {
        const el = document.getElementById(id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= threshold) current = id;
        else break;
      }
      setActive((prev) => (prev === current ? prev : current));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  return active;
}

/** Sticky left-hand agenda for the single-page Reference specification. */
export function ReferenceAgenda({ section }: { section?: string }) {
  const active = useActiveHeading(section);
  const jump = (e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    e.preventDefault();
    const nextHash = `#/${REFERENCE_SLUG}/${id}`;
    if (location.hash !== nextHash) history.replaceState(history.state, "", nextHash);
    scrollToId(id, "smooth");
  };
  return (
    <div className="agenda" role="navigation" aria-label="Specification agenda">
      {REFERENCE_OUTLINE.map((chapter) => {
        const chapterActive = active === chapter.id;
        return (
          <div key={chapter.id} className="agenda-group">
            <a
              href={`#/${REFERENCE_SLUG}/${chapter.id}`}
              className="agenda-chapter"
              aria-current={chapterActive ? "location" : undefined}
              data-active={chapterActive || undefined}
              onClick={(e) => jump(e, chapter.id)}
            >
              {chapter.title}
            </a>
            {chapter.items.length > 0 && (
              <ul className="agenda-list">
                {chapter.items.map((item) => (
                  <li key={item.id}>
                    <a
                      href={`#/${REFERENCE_SLUG}/${item.id}`}
                      className="agenda-item"
                      aria-current={active === item.id ? "location" : undefined}
                      data-active={active === item.id || undefined}
                      onClick={(e) => jump(e, item.id)}
                    >
                      {item.title}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The single-page Alto Reference document. */
export function ReferencePage({ section }: { section?: string }) {
  useEffect(() => {
    if (section && !goToPlace()) scrollToId(section, "auto");
  }, [section]);

  return (
    <article className="doc ref-doc">
      <h1>Web sandbox</h1>
      {webSandbox.chapters.map((c) => (
        <section key={c.chapter.id} className="ref-chapter" dangerouslySetInnerHTML={{ __html: c.html }} />
      ))}
    </article>
  );
}
