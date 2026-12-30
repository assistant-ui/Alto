// Guides and examples in the standalone site and the Alto shell. Only this reader loads the articles.
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type Ref } from "react";
import { escapes } from "alto-ui/keys";
import { ArticleBody } from "../../../apps/examples/gallery/article.tsx";
import docs from "virtual:docs";
import { readerReady } from "./first-doc";
import { FreshDocLink } from "./fresh-doc-link";
import type { readArticle } from "./doc-content";
import { useDownload } from "./reader-load";
import { DocStarts } from "./doc-starts";
import { DocSearch } from "./doc-search";
import { docPath, markdownPath, plainPress, SECTIONS, toHeading, type Category, type Doc } from "./doc-list";
import { Button, CodeBlock, Icon, IconButton } from "./ds";
import { Pictured, PlacesHere } from "./places";
import { ErrorBoundary } from "../src/components/error-boundary";
import { Icon as KitIcon } from "alto-ui/kit/icons";
import { GithubLogo } from "alto-ui/kit/logos";
import { SOURCE } from "../src/name";

type Go = (path: string) => void;

/** Alto's source, over every page of the docs. */
const Source = () => <a className="ex-source" href={SOURCE} target="_blank" rel="noopener" aria-label="Alto on GitHub"><KitIcon name={GithubLogo} size={18} /><span>GitHub</span></a>;

const sections = (Object.keys(SECTIONS) as Category[]).map((key) => {
  const groups = new Map<string, Doc[]>();
  for (const doc of docs) {
    if (doc.category !== key) continue;
    if (!groups.has(doc.group)) groups.set(doc.group, []);
    groups.get(doc.group)!.push(doc);
  }
  return { key, ...SECTIONS[key], groups: [...groups] };
});

function Group({ name, items, current }: { name: string; items: Doc[]; current?: Doc }) {
  return (
    <div className="ex-guide-group">
      <h3>{name}</h3>
      <ul>
        {items.map((d) => <li key={d.slug}><a href={docPath(d)} data-doc aria-current={d === current ? "page" : undefined}>{d.title}</a></li>)}
      </ul>
    </div>
  );
}

function Index({ go, missing }: { go: Go; missing: boolean }) {
  return (
    <div className="ex-explore ex-library">
      <header className="ex-library-head">
        <div>
          <div className="ex-library-title"><h1 tabIndex={-1}>Alto docs</h1><a href="/docs/developer-preview" data-doc>Developer preview</a></div>
          {missing
            ? <p role="status">We couldn’t find that page. Search the docs or choose a guide below.</p>
            : <p>New to Alto? <a href="/docs/what-is-alto" data-doc>Take a tour</a> or <a href="/docs/troubleshooting" data-doc>get help</a>.</p>}
        </div>
        <Source />
        <DocSearch go={go} />
      </header>
      <nav className="ex-doc-tasks" aria-label="Common questions">
        <a href="/docs/troubleshooting#my-file-is-missing" data-doc><Icon name="folder-open" size={17} />Find a lost file</a>
        <a href="/docs/devices" data-doc><Icon name="smart-phone-01" size={17} />Switch devices</a>
        <a href="/docs/sharing#stop-sharing" data-doc><Icon name="link-01" size={17} />Stop sharing</a>
        <a href="/docs/ai-and-voice#control-spending" data-doc><Icon name="sliders-horizontal" size={17} />Limit AI costs</a>
      </nav>
      <DocStarts />
      <nav className="ex-jumps" aria-label="Guide sections">
        {sections.map(({ key, title }) => <a key={key} href={`#${key}`}>{title}</a>)}
      </nav>
      {sections.map(({ key, title, groups }) => (
        <section className="ex-library-section" key={key} aria-labelledby={key}>
          <h2 id={key} tabIndex={-1}>{title}</h2>
          <div>{groups.map(([name, items]) => <Group key={name} name={name} items={items} />)}</div>
        </section>
      ))}
    </div>
  );
}

// Scroll only the list. scrollIntoView could move the article the reader is following.
function revealCurrent(box: Element | null | undefined) {
  if (!box || box.scrollHeight <= box.clientHeight) return;
  const item = box.querySelector<HTMLElement>("[aria-current]");
  if (!item) {
    box.scrollTop = 0;
    return;
  }
  const offset = item.getBoundingClientRect().top - box.getBoundingClientRect().top;
  const room = box.clientHeight - item.offsetHeight;
  if (offset < 0 || offset > room) {
    // Never above the top: in a very low window the list can be lower than the link.
    box.scrollTop += offset - Math.max(0, Math.min(box.clientHeight / 3, room / 2));
  }
}

// Only the chapter list and the wide outline scroll independently of the article.
function useGuideNav(current: string) {
  const nav = useRef<HTMLElement>(null);
  const list = () => nav.current?.closest(".ex-chapters nav, .ex-guide-side");
  useLayoutEffect(() => revealCurrent(list()), [current]);
  useLayoutEffect(() => {
    const box = list();
    if (!box) return;
    // Only as the list appears (a wider page; Browse does it itself). A section opened in it or a resized window leaves it where the reader put it.
    let height = 0;
    const resize = new ResizeObserver(() => {
      if (!height) revealCurrent(box);
      height = box.clientHeight;
    });
    resize.observe(box);
    return () => resize.disconnect();
  }, []);
  return nav;
}

function Sidebar({ doc, go, search }: { doc: Doc; go: Go; search: Ref<() => void> }) {
  const nav = useGuideNav(doc.slug);
  const toggle = useRef<HTMLButtonElement>(null);
  const chapters = useId();
  const [expanded, setExpanded] = useState(false);
  // Only pointer presses fold the list. On navigation the current link needs its final position right away.
  const [motionFor, setMotionFor] = useState<Doc>();
  const press = (e: MouseEvent) => setMotionFor(e.detail ? doc : undefined);
  useLayoutEffect(() => {
    setExpanded(false);
    setMotionFor(undefined);
  }, [doc]);
  return (
    <div
      className="ex-chapters"
      data-open={expanded}
      data-motion={motionFor === doc || undefined}
      onKeyDown={(e) => {
        if (expanded && escapes(e)) {
          setMotionFor(undefined);
          setExpanded(false);
          toggle.current?.focus();
        }
      }}
    >
      <div className="ex-chapter-bar">
        <a className="ex-skip-article" href="#article-start">
          Skip to article
        </a>
        <a className="ex-docs-back" href="/docs" data-doc>
          <Icon name="arrow-left-02" size={16} /> All docs
        </a>
        <Source />
        <button
          type="button"
          className="ex-browse"
          ref={toggle}
          aria-expanded={expanded}
          aria-controls={chapters}
          onClick={(e) => {
            press(e);
            e.currentTarget.focus({ preventScroll: true });
            if (!expanded) revealCurrent(nav.current);
            setExpanded(!expanded);
          }}
        >
          Browse <Icon name="arrow-down-01" size={14} />
        </button>
        <DocSearch go={go} open={search} />
      </div>
      <nav id={chapters} ref={nav} aria-label="Alto guides">
        {sections.map(({ key, title, groups, icon }) => (
          <details key={key} open={doc.category === key}>
            <summary onClick={press}><Icon name={icon} size={17} />{title}<Icon name="arrow-down-01" size={14} /></summary>
            {groups.map(([name, items]) => <Group key={name} name={name} items={items} current={doc} />)}
          </details>
        ))}
      </nav>
    </div>
  );
}

/** `drawn`: the article is there, so its headings can be found. */
function Outline({ doc, drawn, children }: { doc: Doc; drawn: boolean; children?: ReactNode }) {
  const [current, setCurrent] = useState("");
  const nav = useGuideNav(current);
  useEffect(() => {
    const headings = [...doc.headings].reverse().map(({ id }) => document.getElementById(id)).filter((el): el is HTMLElement => !!el);
    if (!headings.length) return;
    const main = headings[0].closest(".main");
    const page = main ?? document.documentElement;
    const scroller = main ?? window;
    const update = () => {
      // A few pixels under where a link to a heading puts it, which the phone's status bar and its row move.
      const line = (main?.getBoundingClientRect().top ?? 0) + parseFloat(getComputedStyle(headings[0]).scrollMarginTop) + 8;
      // Several short sections can land at the very same scroll position. Keep the one the reader chose.
      if (page.scrollHeight - page.clientHeight - page.scrollTop <= 1) {
        const linked = headings.find((h) => h === document.activeElement) ?? headings.find((h) => "#" + h.id === location.hash);
        if (linked && linked.getBoundingClientRect().top >= line - 10) return setCurrent(linked.id);
        // Scrolled here by the reader: the last one in view.
        const last = page.scrollTop > 0 && headings.find((h) => h.getBoundingClientRect().top < innerHeight);
        if (last) return setCurrent(last.id);
      }
      setCurrent(headings.find((h) => h.getBoundingClientRect().top <= line)?.id ?? "");
    };
    scroller.addEventListener("scroll", update, { passive: true });
    window.addEventListener("hashchange", update);
    for (const h of headings) h.addEventListener("focus", update);
    update();
    return () => {
      scroller.removeEventListener("scroll", update);
      window.removeEventListener("hashchange", update);
      for (const h of headings) h.removeEventListener("focus", update);
    };
  }, [doc, drawn]);
  if (!doc.headings.length && !children) return null;
  return (
    <nav ref={nav} className="ex-outline" aria-label="On this page" onClick={(e) => {
      if (plainPress(e) && (e.target as Element).closest("a")) e.currentTarget.closest("details")?.removeAttribute("open");
    }}>
      {children}
      <span>On this page</span>
      {doc.headings.map(({ id, title, level }) => (
        <a key={id} href={`#${id}`} aria-current={current === id ? "location" : undefined} data-level={level}>{title}</a>
      ))}
    </nav>
  );
}

/**
 * Where there is no room beside the article: a row over its top once its title has scrolled away, with the
 * title, which opens its headings, and search. In a low window it makes way while the page scrolls down.
 */
function ReadingRow({ doc, drawn, onSearch }: { doc: Doc; drawn: boolean; onSearch: () => void }) {
  const row = useRef<HTMLDivElement>(null);
  const headings = useRef<HTMLDetailsElement>(null);
  const [shown, setShown] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const el = row.current!;
    const title = el.parentElement!.querySelector(".ex-doc h1")!;
    const main = el.closest(".main");
    const low = matchMedia("(max-height: 500px)");
    let last = 0, anchor = "", jumping = false;
    let ended: ReturnType<typeof setTimeout>;
    const update = () => {
      const at = main ? main.scrollTop : scrollY;
      const past = title.getBoundingClientRect().bottom < el.getBoundingClientRect().top;
      const inUse = !!el.querySelector("[open], :focus-visible");
      const up = at < last, still = at === last;
      // A jump to a heading still needs the title, even in landscape. A smooth one is many scrolls, and is over once
      // they stop: by time, as Safari has scrollend only since 26.2.
      if (location.hash && location.hash !== anchor) jumping = location.hash !== "#guide-top";
      anchor = location.hash;
      clearTimeout(ended);
      ended = setTimeout(() => (jumping = false), 150);
      const show = !low.matches || jumping || up;
      last = at;
      setShown((was) => inUse || (past && (show || (still && was))));
    };
    // The heading the address has already, pressed again, is a jump too.
    const press = (e: Event) => {
      if ((e.target as Element).closest?.('a[href^="#"]')) anchor = "";
    };
    const scroller = main ?? window;
    scroller.addEventListener("scroll", update, { passive: true });
    document.addEventListener("click", press);
    update();
    // A linked heading is gone to once its chapter is here.
    anchor = "";
    return () => {
      clearTimeout(ended);
      scroller.removeEventListener("scroll", update);
      document.removeEventListener("click", press);
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!headings.current?.contains(e.target as Node)) headings.current?.removeAttribute("open");
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
    };
  }, [open]);
  return (
    <div className="ex-reading" ref={row} data-shown={shown}>
      <div>
        <details ref={headings} onToggle={(e) => setOpen(e.currentTarget.open)} onKeyDown={(e) => {
          if (!open || !escapes(e)) return;
          e.stopPropagation();
          e.currentTarget.removeAttribute("open");
          e.currentTarget.querySelector("summary")!.focus();
        }}>
          <summary aria-label={`${doc.title}: on this page`}><span>{doc.title}</span><Icon name="arrow-down-01" size={14} /></summary>
          {open && (
            <Outline doc={doc} drawn={drawn}>
              <div className="ex-reading-links">
                <a href="#guide-top"><Icon name="arrow-up-02" size={16} />Back to top</a>
                <a href="/docs" data-doc><Icon name="book-open-01" size={16} />All docs</a>
                {doc.download && <a href={doc.download} download><Icon name="file-zip" size={16} />Download project</a>}
              </div>
            </Outline>
          )}
        </details>
        <IconButton icon="search-01" label="Search docs" size="lg" aria-haspopup="dialog" onClick={onSearch} />
      </div>
    </div>
  );
}

function Markdown({ doc }: { doc: Doc }) {
  const [state, setState] = useState<"ready" | "copying" | "done" | "manual">("ready");
  const path = markdownPath(doc);
  useEffect(() => {
    if (state !== "done") return;
    const timeout = setTimeout(() => setState("ready"), 2000);
    return () => clearTimeout(timeout);
  }, [state]);
  async function copy() {
    setState("copying");
    try {
      const raw = fetch(path).then(async (res) => {
        if (!res.ok) throw new Error();
        const text = await res.text();
        if (!text.startsWith("# ")) throw new Error();
        return new Blob([text], { type: "text/plain" });
      });
      if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
        // Keep the clipboard write inside the click on browsers that require it, including Safari.
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": raw })]);
      } else {
        const text = await (await raw).text();
        await navigator.clipboard.writeText(text);
      }
      setState("done");
    } catch {
      setState("manual");
    }
  }
  return (
    <div className="ex-doc-tools">
      {doc.download && <a href={doc.download} download><Icon name="file-zip" size={16} />Download project</a>}
      <Button size="sm" variant="ghost" icon={state === "done" ? "tick-02" : "copy-01"} disabled={state === "copying"} onClick={copy}>
        {state === "done" ? "Copied" : "Copy Markdown"}
      </Button>
      <a href={path} target="_blank" rel="noopener"><Icon name="file-01" size={16} />View Markdown</a>
      {state === "manual" && <span role="status">Open View Markdown to copy the text.</span>}
    </div>
  );
}

const LANGUAGES: Record<string, string> = { sh: "Terminal", js: "JavaScript", jsx: "JSX", ts: "TypeScript", tsx: "TSX", json: "JSON", html: "HTML", css: "CSS", text: "Text" };

function decorateBlock(el: Element, i: number): ReactNode {
  if (el.matches("details.doc-source")) {
    const code = el.querySelector(":scope > pre.doc-code");
    const label = el.querySelector(":scope > summary")?.textContent;
    if (label && code) return (
      <details className="doc-source" key={i}>
        <summary>{label}<Icon name="arrow-down-01" size={15} /></summary>
        {decorateBlock(code, 0)}
      </details>
    );
  }
  if (el.matches("pre.doc-code")) {
    const [lang, file] = (el.getAttribute("data-language") || "").split(/\s+/, 2);
    return (
      <CodeBlock
        key={i}
        className={lang === "sh" ? "doc-terminal" : undefined}
        title={file ?? LANGUAGES[lang] ?? lang}
        code={el.textContent}
        plain={lang === "text"}
      />
    );
  }
  if (el.matches("h2, h3")) {
    const Heading = el.tagName === "H2" ? "h2" : "h3";
    return (
      <Heading key={i} id={el.id} tabIndex={-1}>
        <span dangerouslySetInnerHTML={{ __html: el.innerHTML }} />
        <a href={`#${el.id}`} aria-label={`Link to ${el.textContent}`}><Icon name="link-01" size={16} /></a>
      </Heading>
    );
  }
}

/** The article's text, from the page or a downloaded chapter. */
function Body({ doc, chapter, onDrawn }: { doc: Doc; chapter: ReturnType<typeof readArticle>; onDrawn: (doc: Doc) => void }) {
  const places = useContext(PlacesHere);
  const pictured = useContext(Pictured);
  const pages = useDownload(chapter);
  const from = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (!pages) {
      from.current = document.activeElement;
      return;
    }
    // With a cached chapter there was no wait. Focus is still on the control that opened the section.
    if (!pictured) toHeading(location.hash, from.current ?? document.activeElement);
    // Back here, it goes on where it was left.
    places.current?.goToPlace();
    onDrawn(doc);
  }, [doc, onDrawn, pages, pictured, places]);
  return pages ? <ArticleBody html={pages[doc.slug]!} enhance={decorateBlock} /> : <Waiting />;
}

/** In the article's place while its chapter loads. It only speaks up when that takes long. */
function Waiting() {
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), 1500);
    return () => clearTimeout(timer);
  }, []);
  // The article that loads is beside the words, not around them: a screen reader holds back what is in a busy element.
  return <div className="ex-doc-wait" role="status">{long && "Still loading this article…"}<span aria-busy="true" /></div>;
}

type Reading = { doc: Doc; chapter: ReturnType<typeof readArticle>; retry: () => void };

function Article({ doc, chapter, retry, go }: Reading & { go: Go }) {
  const [drawnDoc, setDrawn] = useState<Doc>();
  const drawn = drawnDoc === doc;
  const group = docs.filter((p) => p.category === doc.category);
  const i = group.indexOf(doc);
  const before = group[i - 1], after = group[i + 1];
  const search = useRef<() => void>(null);
  return (
    <>
    <ReadingRow key={`row-${doc.slug}`} doc={doc} drawn={drawn} onSearch={() => search.current?.()} />
    <div className="ex-reader" id="guide-top">
      <Sidebar doc={doc} go={go} search={search} />
      <article className="ex-doc ex-prose" key={doc.slug}>
        <header>
          <div className="ex-doc-meta">{doc.group} <span>·</span> {doc.minutes} min read</div>
          <h1 id="article-start" tabIndex={-1}>{doc.title}</h1>
          {doc.download && <a className="ex-download" href={doc.download} download><Icon name="file-zip" size={17} />Download project</a>}
          {doc.headings.length > 0 && (
            <details className="ex-outline-small">
              <summary>On this page<Icon name="arrow-down-01" size={14} /></summary>
              <Outline doc={doc} drawn={drawn} />
            </details>
          )}
        </header>
        <ErrorBoundary
          fallback={(_, reset) => (
            <div className="ex-doc-wait" role="alert">
              <p>This article didn’t load.</p>
              <div className="ex-doc-retry">
                <Button variant="outline" onClick={() => { retry(); reset(); }}>Try again</Button>
                <FreshDocLink doc={doc}>Open article in a new tab</FreshDocLink>
              </div>
            </div>
          )}
        >
          <Body doc={doc} chapter={chapter} onDrawn={setDrawn} />
        </ErrorBoundary>
        <div className="ex-tools-small"><Markdown doc={doc} /></div>
        <nav className="ex-next" aria-label="Adjacent guides">
          {before && <a href={docPath(before)} data-doc rel="prev"><small><Icon name="arrow-left-02" size={15} />Previous</small>{before.title}</a>}
          {after && <a href={docPath(after)} data-doc rel="next"><small>Next<Icon name="arrow-right-02" size={15} /></small>{after.title}</a>}
        </nav>
      </article>
      <aside className="ex-guide-side" key={`aside-${doc.slug}`}>
        <Outline doc={doc} drawn={drawn} />
        <Markdown doc={doc} />
      </aside>
    </div>
    </>
  );
}

export default function Docs({ article, go, missing, focusOnOpen }: { article?: Reading; go: Go; missing: boolean; focusOnOpen: boolean }) {
  const places = useContext(PlacesHere);
  const pictured = useContext(Pictured);
  const root = useRef<HTMLDivElement>(null);
  const doc = article?.doc;
  const previous = useRef(focusOnOpen ? null : doc);
  useLayoutEffect(() => {
    if (pictured) return;
    readerReady();
    // An article handles its own anchor when the chapter arrives. On a change of page without
    // an anchor, continue from its title, even when the link in the sidebar is still mounted.
    if (!doc) toHeading(location.hash);
    if (previous.current !== doc && !location.hash) {
      const active = document.activeElement;
      if (active === document.body || root.current?.contains(active)) root.current?.querySelector("h1")?.focus({ preventScroll: true });
    }
    previous.current = doc;
  }, [doc, pictured]);
  // Back or Forward within this article: alto-ui/places goes to where the reader left it. The section in the address gets
  // the focus as well when it is in view there, or when nothing has it (Firefox).
  useEffect(() => {
    if (pictured) return;
    const path = location.pathname;
    const back = () => {
      if (!doc || location.pathname !== path || !location.hash) return;
      const top = document.getElementById(location.hash.slice(1))?.getBoundingClientRect().top ?? -1;
      if ((top < 0 || top > innerHeight) && document.activeElement !== document.body) return;
      toHeading(location.hash);
      places.current?.goToPlace();
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [doc, pictured, places]);
  function follow(e: MouseEvent) {
    const href = plainPress(e) && (e.target as Element).closest("a[data-doc]")?.getAttribute("href");
    if (!href) return;
    e.preventDefault();
    go(href);
  }
  return (
    <div ref={root} className="ex-docs" lang="en" onClick={follow}>
      {article ? <Article {...article} go={go} /> : <Index go={go} missing={missing} />}
    </div>
  );
}
