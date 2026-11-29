// The docs reader: a sidebar of pages, grouped by folder, and the current
// page. Routes are hashes (src/route.ts), so every link works offline and
// inside the app's sandbox. Drawn with appos-ui, as nomOS and the Board are;
// a page reads in appos-ui's prose, as a blueprint does.
import "./styles.css";
// Light or dark as the shell says, outside appOS too (a dev server): appos-client keeps <html>'s "dark" class.
import "appos-client";
import { Button, cn } from "appos-ui";
import { Menu } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { build, pages, redirects, version } from "virtual:docs-pages";
import { resolveRoute } from "./route";

type Page = (typeof pages)[number];

/** Where the hash points: the page and heading, after an old link's redirect. */
function current() {
  const { index, section, redirect } = resolveRoute(location.hash, pages, redirects);
  if (redirect) history.replaceState(null, "", redirect);
  return { index, section };
}

/** Top-level pages, then a titled list per folder, in content/ order. */
const groups: { title: string | null; pages: Page[] }[] = [];
for (const p of pages) {
  const last = groups.at(-1);
  if (p.group !== null && last?.title === p.group) last.pages.push(p);
  else groups.push({ title: p.group, pages: [p] });
}

const LINK = "block rounded-control px-2.5 py-1.5 text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground aria-[current=page]:bg-foreground/[0.06] aria-[current=page]:font-medium aria-[current=page]:text-foreground pointer-coarse:py-2.5";

function Docs() {
  const [route, setRoute] = useState(current);
  const { index, section } = route;
  const [open, setOpen] = useState(false);
  const content = useRef<HTMLElement>(null);
  const page = pages[index]!;
  const prev = pages[index - 1];
  const next = pages[index + 1];

  useEffect(() => {
    const onHash = () => {
      setRoute(current());
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("hashchange", onHash);
    document.addEventListener("keydown", onKey);
    return () => {
      removeEventListener("hashchange", onHash);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    document.title = `${page.title} · appOS Docs`;
  }, [page]);
  // A new page starts at its top; a heading in the route scrolls to it.
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [page]);
  // Every route, even one that lands where the page already is (an old link to the section showing).
  useLayoutEffect(() => {
    if (section) document.getElementById(section)?.scrollIntoView({ block: "start" });
  }, [route]);

  return (
    <div className="flex h-dvh flex-col md:flex-row">
      <header className="flex h-bar shrink-0 items-center gap-1 border-b bg-background px-2 pt-[env(safe-area-inset-top)] md:hidden">
        <Button variant="ghost" size="icon" aria-label="Pages" aria-expanded={open} aria-controls="nav" onClick={() => setOpen(!open)}>
          <Menu />
        </Button>
        <span className="text-title">appOS Docs</span>
      </header>
      <nav
        id="nav"
        aria-label="Pages"
        className={cn(
          "flex w-62 shrink-0 flex-col overflow-y-auto bg-sidebar px-3 py-5 max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-20 max-md:w-[min(17.5rem,82vw)] max-md:pt-[max(1.25rem,env(safe-area-inset-top))] max-md:transition-transform max-md:duration-200 md:border-r",
          !open && "max-md:-translate-x-full",
          open && "max-md:shadow-2xl",
        )}
      >
        <a href="#/" className="px-2.5 pb-4 text-title">
          appOS Docs
        </a>
        <ul className="flex-1">
          {groups.map((g, i) => {
            const links = g.pages.map((p) => (
              <li key={p.slug}>
                <a href={`#/${p.slug}`} aria-current={p === page ? "page" : undefined} className={LINK}>
                  {p.title}
                </a>
              </li>
            ));
            if (g.title === null) return links;
            return (
              <li key={g.title} className={cn(i > 0 && "mt-4")}>
                <h2 className="px-2.5 py-1 text-meta font-medium text-muted-foreground">{g.title}</h2>
                <ul>{links}</ul>
              </li>
            );
          })}
        </ul>
        <p className="mx-2.5 mt-4 text-meta text-muted-foreground">{`Version ${version}${build === null ? "" : ` (${build})`}`}</p>
      </nav>
      {open && <div className="fixed inset-0 z-10 bg-black/30 md:hidden" onClick={() => setOpen(false)} />}
      <main ref={content} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-gutter pt-6 pb-[max(3rem,env(safe-area-inset-bottom))] md:px-14 md:pt-12 md:pb-16">
        <article
          key={page.slug}
          className="page prose mx-auto max-w-2xl"
          // The pages are this app's own Markdown, rendered at build time (vite.config.ts).
          dangerouslySetInnerHTML={{ __html: page.html }}
          onClick={(e) => {
            // Heading links point at their section without leaving the page.
            const a = (e.target as Element).closest<HTMLAnchorElement>("a[data-section]");
            if (!a) return;
            e.preventDefault();
            history.replaceState(null, "", `#/${page.slug}/${a.dataset.section}`);
            setRoute(current());
            document.getElementById(a.dataset.section!)?.scrollIntoView({ block: "start" });
          }}
        />
        <footer className="mx-auto mt-12 flex max-w-2xl justify-between gap-3 border-t pt-5">
          {prev ? <PagerLink page={prev} label="Previous" /> : <span />}
          {next && <PagerLink page={next} label="Next" className="ml-auto text-right" />}
        </footer>
      </main>
    </div>
  );
}

function PagerLink({ page, label, className }: { page: Page; label: string; className?: string }) {
  return (
    <a href={`#/${page.slug}`} className={cn("flex min-w-0 flex-col rounded-surface border px-3.5 py-2.5 font-medium hover:bg-muted/60", className)}>
      <span className="text-meta font-normal text-muted-foreground">{label}</span>
      {page.title}
    </a>
  );
}

createRoot(document.getElementById("root")!).render(<Docs />);
