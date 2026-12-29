import { Fragment, lazy, memo, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ErrorBoundary } from "../../../workers/dashboard/src/components/error-boundary.tsx";
import { DownloadProject } from "./download.tsx";
import { markdownHtml } from "./markdown.ts";
import type { Base } from "../scripts/base.ts";
import { goToPlace } from "./arrival.ts";
import { slugNow } from "./doc-names.ts";
import { examples, linkHref, type Codebase, type Example, type HostModule, type SourceFile } from "./examples.ts";
import { API, CONCEPTS, DOCS, REFERENCE_DOC, SECTIONS, type DocSection } from "./docs.tsx";
import { REFERENCE_LEGACY_SLUGS, REFERENCE_OUTLINE, REFERENCE_SLUG, ReferenceAgenda } from "./reference.tsx";
import { PageOptions, Sidebar } from "./sidebar.tsx";

// Memoized: switching tabs re-renders the page, and a hidden tab's content must not draw again for it.
const AltoApp = lazy(async () => ({ default: (await import("@alto-os/shell/react")).AltoApp }));
const Source = memo(lazy(() => import("./source.tsx")));
const Transcript = memo(lazy(() => import("./transcript.tsx")));

// The route is the hash: #/<slug>, #/<slug>/<file path> to open one file ("#/hello/app/vite.config.ts",
// "#/ai/host/src/host.tsx"), #/<slug>/project for the download, or #/<slug>/source for the agent run.
// An article is #/<slug> or #/<slug>/<heading>, e.g. #/shell-api/fixed-options.
function useRoute(): { slug: string; file?: string } {
  const hash = useSyncExternalStore(
    (fn) => {
      addEventListener("hashchange", fn);
      return () => removeEventListener("hashchange", fn);
    },
    () => location.hash,
  );
  let path = hash.replace(/^#\/?/, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // A pasted link can end halfway through an escape. Keep the page even if the heading doesn't match.
  }
  const [slug = "", ...file] = path.split("/");
  return { slug, file: file.length ? file.join("/") : undefined };
}

/** A file of the agent's repository (the example's app folder) as a link to it in the Code tab, when the example keeps it. */
const fileHref = (example: (typeof examples)[number], path: string) =>
  example.codebases.some((c) => c.files.some((f) => f.path === `app/${path}`)) ? `#/${example.slug}/app/${path}` : undefined;

const firstSlugOf = (section: DocSection): string =>
  ({ concepts: CONCEPTS[0].slug, api: API[0].slug, spec: REFERENCE_SLUG, examples: examples[0].slug })[section];

export function App() {
  const route = useRoute();
  const legacyRefSection = Object.hasOwn(REFERENCE_LEGACY_SLUGS, route.slug) ? REFERENCE_LEGACY_SLUGS[route.slug] : undefined;
  const doc = legacyRefSection !== undefined ? REFERENCE_DOC : DOCS.find((d) => d.slug === slugNow(route.slug));
  const docSection = legacyRefSection !== undefined ? (route.file || legacyRefSection || undefined) : route.file;
  const example = examples.find((e) => e.slug === route.slug) ?? examples[0];
  const section: DocSection = doc ? doc.section : "examples";
  const lastSlug = useRef<Partial<Record<DocSection, string>>>({});
  lastSlug.current[section] =
    section === "spec" ? (docSection ? `${REFERENCE_SLUG}/${docSection}` : REFERENCE_SLUG) : doc ? doc.slug : example.slug;
  const switchSection = (next: DocSection) => {
    const slug = lastSlug.current[next] ?? firstSlugOf(next);
    if (slug) location.hash = `#/${slug}`;
  };
  const files = example.codebases.flatMap((c) => c.files);
  const current = files.find((f) => f.path === route.file) ?? example.codebases[0].main;
  const open = example.codebases.find((c) => c.files.includes(current))!;
  const hasRun = !!(example.prompt || example.trajectory);
  // A nested app sends AI requests to the outer host (packages/shell/src/embed.ts).
  // Only a standalone site can demonstrate these particular services, permissions and budgets.
  const ownSite = import.meta.env.MODE === "app" && /^(04-ai|05-permissions-and-spend)\//.test(example.folder);
  const tab = route.file === "source" && hasRun ? "source"
    : route.file === "project" || route.file === "source" || (ownSite && !route.file) ? "project"
    : route.file ? "code" : "app";
  const lastFile = useRef(new Map<string, SourceFile>());
  if (tab === "code") lastFile.current.set(`${example.slug}:${open.dir}`, current);
  // Resetting a hidden tree to the first file would navigate straight back to Code.
  const fileFor = (c: Codebase) => lastFile.current.get(`${example.slug}:${c.dir}`) ?? c.main;
  const page = doc ?? example;
  const drawn = useRef<object>(undefined);
  useLayoutEffect(() => {
    // A new article starts at the top. An explicit heading scrolls into view once the article is drawn.
    if (!goToPlace() && page !== drawn.current) window.scrollTo(0, 0);
    drawn.current = page;
  }, [page, route.slug, route.file]);
  useEffect(() => {
    document.title = `${doc ? doc.title : example.title} · Alto examples`;
  }, [doc, example]);
  return (
    <div className="layout">
      <header className="top">
        <a className="brand" href="#/">
          Alto examples
        </a>
        <div className="top-pickers">
          <select
            className="section-picker"
            aria-label="Documentation type"
            value={section}
            onChange={(e) => switchSection(e.target.value as DocSection)}
          >
            {SECTIONS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <select
            className="picker"
            aria-label={section === "spec" ? "Section" : "Page"}
            value={
              section === "spec"
                ? docSection
                  ? `${REFERENCE_SLUG}/${docSection}`
                  : `${REFERENCE_SLUG}/${REFERENCE_OUTLINE[0].id}`
                : doc
                  ? doc.slug
                  : example.slug
            }
            onChange={(e) => (location.hash = `#/${e.target.value}`)}
          >
            {section === "spec"
              ? REFERENCE_OUTLINE.map((chapter) => (
                  <optgroup key={chapter.id} label={chapter.title}>
                    <option value={`${REFERENCE_SLUG}/${chapter.id}`}>{chapter.title}</option>
                    {chapter.items.map((item) => (
                      <option key={item.id} value={`${REFERENCE_SLUG}/${item.id}`}>
                        {item.title}
                      </option>
                    ))}
                  </optgroup>
                ))
              : <PageOptions section={section} />}
          </select>
        </div>
      </header>
      <nav className="side" aria-label="Documentation">
        <div className="side-inner">
          <div className="side-head">
            <a className="brand" href="#/">
              Alto examples
            </a>
            <select
              className="section-picker"
              aria-label="Documentation type"
              value={section}
              onChange={(e) => switchSection(e.target.value as DocSection)}
            >
              {SECTIONS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          {section === "spec" ? (
            <ReferenceAgenda section={docSection} />
          ) : (
            <Sidebar key={section} section={section} current={doc?.slug ?? example.slug} />
          )}
        </div>
      </nav>
      {doc ? (
        <main className="content" key={doc.slug}>
          <ErrorBoundary fallback={() => (
            <p role="alert">Couldn’t open {doc.title}. <button onClick={() => location.reload()}>Reload</button></p>
          )}>
            <doc.Page section={docSection} />
          </ErrorBoundary>
        </main>
      ) : (
        <main className="content example-content" key={example.slug}>
          <div className="example-head">
            <h1>{example.title}</h1>
            <p className="prose">
              {ownSite
                ? "Alto handles AI requests, permissions and spending here. Run the project on your computer to try the example’s own settings."
                : inline(example.body.split("\n\n")[0], example)}
            </p>
          </div>
          <div className="view">
            <div className="tabs" role="tablist" aria-label="View">
              {!ownSite && (
                <a role="tab" id="tab-app" aria-selected={tab === "app"} aria-controls="panel-app" href={`#/${example.slug}`}>
                  App
                </a>
              )}
              {example.codebases.map((c) => (
                <a
                  key={c.dir}
                  role="tab"
                  id={`tab-source-${c.dir}`}
                  aria-selected={tab === "code" && c === open}
                  aria-controls={`panel-source-${c.dir}`}
                  href={`#/${example.slug}/${fileFor(c).path}`}
                >
                  {example.codebases.length > 1 ? `${c.label} code` : "Code"}
                </a>
              ))}
              <a role="tab" id="tab-project" aria-selected={tab === "project"} aria-controls="panel-project" href={`#/${example.slug}/project`}>
                Get project
              </a>
              {hasRun && (
                <a role="tab" id="tab-transcript" aria-selected={tab === "source"} aria-controls="panel-transcript" href={`#/${example.slug}/source`}>
                  Agent run
                </a>
              )}
            </div>
            {!ownSite && (
              <Panel id="app" active={tab === "app"}>
                <div className="app-body">
                  <Host example={example} />
                </div>
              </Panel>
            )}
            {example.codebases.map((c) => (
              <Panel key={c.dir} id={`source-${c.dir}`} active={tab === "code" && c === open}>
                <Source slug={example.slug} codebase={c} file={fileFor(c)} />
              </Panel>
            ))}
            <Panel id="project" active={tab === "project"}>
              <div className="project-pane">
                <div className="project-file">
                  <DownloadProject slug={example.slug} />
                  <span className="muted">alto-{example.slug}.zip</span>
                </div>
                <div className="doc" dangerouslySetInnerHTML={{ __html: markdownHtml(example.steps) }} />
                <Prose example={example} full={ownSite} />
              </div>
            </Panel>
            {hasRun && (
              <Panel id="transcript" active={tab === "source"}>
                {example.base && <StartsFrom base={example.base} />}
                <section className="pane transcript-pane">
                  <Transcript prompt={example.prompt} trajectory={example.trajectory} fileHref={(path) => fileHref(example, path)} />
                </section>
              </Panel>
            )}
          </div>
        </main>
      )}
    </div>
  );
}

/** Load each tab on first use. Keep its state and scroll position when the reader switches away. */
function Panel({ id, active, children }: { id: string; active: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(active);
  if (active && !visited) setVisited(true);
  return (
    <div className="pane-slot" role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} hidden={!active}>
      {visited && (
        <ErrorBoundary fallback={() => (
          <p role="alert" className="pad">Couldn’t open this example. <button onClick={() => location.reload()}>Reload</button></p>
        )}>
          <Suspense fallback={<p role="status" className="muted pad">Loading…</p>}>{children}</Suspense>
        </ErrorBoundary>
      )}
    </div>
  );
}

/** What an agent made the example from: one of the gallery's own bases, or a repository folder at a commit, linked. */
function StartsFrom({ base }: { base: Base }) {
  if (!base.url || !base.commit) {
    return (
      <p className="muted starts-from">
        The agent started with <code>{base.path}</code>. Code highlights its changes.
      </p>
    );
  }
  const repo = base.url.replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");
  return (
    <p className="muted starts-from">
      The agent started with{" "}
      <a href={`${base.url.replace(/\.git$/, "")}/tree/${base.commit}${base.path && `/${base.path}`}`}>
        {repo}
        {base.path && `/${base.path}`}
      </a>{" "}
      at <code>{base.commit.slice(0, 7)}</code>. Code highlights its changes.
    </p>
  );
}

/** The example's own site, or for an app alone the gallery's: the app's bundle, as <AltoApp> embeds it. */
function Host({ example }: { example: Example }) {
  if (!example.host) return <AltoApp src={`/apps/${example.slug}.wbn`} style={{ flex: 1 }} />;
  return <HostPage load={example.host} />;
}

function HostPage({ load }: { load: () => Promise<HostModule> }) {
  const [mod, setMod] = useState<HostModule>();
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    load().then((m) => live && setMod(m));
    return () => {
      live = false;
    };
  }, [load]);
  useEffect(() => {
    if (mod?.mount && el.current) return mod.mount(el.current);
  }, [mod]);
  if (!mod) return <p className="muted pad">Loading…</p>;
  if (mod.default) return <mod.default />;
  return <div ref={el} className="mount" />;
}

/** README prose: paragraphs and "- " lists, with `code` and [links](url). A relative link opens that file. */
function Prose({ example, full }: { example: Example; full: boolean }) {
  const blocks = example.body.split(/\n\s*\n/).filter((b) => b.trim()).slice(full ? 0 : 1);
  return (
    <div className="prose">
      {blocks.map((b, i) => {
        const lines = b.split("\n");
        if (lines.every((l) => l.startsWith("- ")))
          return (
            <ul key={i}>
              {lines.map((l, j) => (
                <li key={j}>{inline(l.slice(2), example)}</li>
              ))}
            </ul>
          );
        return <p key={i}>{inline(lines.join(" "), example)}</p>;
      })}
    </div>
  );
}

function inline(text: string, example: Example): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/).map((part, i) => {
    if (part.startsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
    if (part.startsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (link) {
      return (
        <a key={i} href={linkHref(example, link[2])}>
          {link[1]}
        </a>
      );
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}
