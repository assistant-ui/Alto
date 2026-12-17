import { AppOSApp } from "@assistant-ui/appos-host/react";
import { Component, Fragment, lazy, memo, Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Base } from "../scripts/base.ts";
import { examples, linkHref, type Example, type HostModule, type SourceFile } from "./examples.ts";
import { DOCS, DOCS_AREA } from "./Docs.tsx";
import { docPathOf, pathOf, Sidebar } from "./Sidebar.tsx";

// Memoized: switching tabs re-renders the page, and a hidden tab's content must not draw again for it.
const Source = memo(lazy(() => import("./Source.tsx")));
const Transcript = memo(lazy(() => import("./Transcript.tsx")));

// The route is the hash: #/<slug>, #/<slug>/<file path> to open one file ("#/hello/app/vite.config.ts",
// "#/ai/host/src/host.tsx"), or #/<slug>/source for the Source tab. A Docs page is #/<its slug>, or #/<its slug>/<a heading's id>: #/what-is-appos, #/signing/keys (gallery/Docs.tsx).
function useRoute(): { slug: string; file?: string } {
  const hash = useSyncExternalStore(
    (fn) => {
      addEventListener("hashchange", fn);
      return () => removeEventListener("hashchange", fn);
    },
    () => location.hash,
  );
  const [slug = "", ...file] = decodeURIComponent(hash.replace(/^#\/?/, "")).split("/");
  return { slug, file: file.length ? file.join("/") : undefined };
}

// The page: the examples in the sidebar; the open one's README, then tabs: App (the running app, the default), then a
// Code tab per codebase, each its file tree beside the open file's code, as Bakeoff shows a run's files (an app alone
// has one, Code; a host and an app have Host Code and App Code; a file in the URL opens the tab of its codebase), then
// Source: the prompt the example was made from and the agent's run that made it, as a conversation (Transcript.tsx),
// or an empty state for an example that keeps neither.
export function App() {
  const route = useRoute();
  const doc = DOCS.find((d) => d.slug === route.slug);
  const example = examples.find((e) => e.slug === route.slug) ?? examples[0];
  const files = example.codebases.flatMap((c) => c.files);
  const current = files.find((f) => f.path === route.file) ?? example.codebases[0].main;
  const open = example.codebases.find((c) => c.files.includes(current))!;
  const tab: Tab = route.file === "source" ? "source" : route.file ? "code" : "app";
  // The tabs open so far, by example, and each codebase's file last open, which its hidden Code tab keeps showing.
  const opened = useMounted(`${example.slug}:${tab === "code" ? `code:${open.dir}` : tab}`, example);
  const lastFile = useRef(new Map<string, SourceFile>());
  if (tab === "code") lastFile.current.set(`${example.slug}:${open.dir}`, current);
  useEffect(() => {
    document.title = `${doc ? doc.title : example.title} · appOS examples`;
  }, [doc, example]);
  return (
    <div className="layout">
      <header className="top">
        <a className="brand" href="#/">
          appOS examples
        </a>
        <select
          className="picker"
          aria-label="Example"
          value={doc ? doc.slug : example.slug}
          onChange={(e) => (location.hash = `#/${e.target.value}`)}
        >
          {[...new Set(examples.map((e) => e.area))].map((area) => (
            <optgroup key={area} label={area}>
              {examples
                .filter((e) => e.area === area)
                .map((e) => (
                  <option key={e.slug} value={e.slug}>
                    {e.title}
                  </option>
                ))}
            </optgroup>
          ))}
          {[...new Set(DOCS.map((d) => d.group))].map((group) => (
            <optgroup key={group ?? ""} label={group ? `${DOCS_AREA}: ${group}` : DOCS_AREA}>
              {DOCS.filter((d) => d.group === group).map((d) => (
                <option key={d.slug} value={d.slug}>
                  {d.title}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </header>
      <nav className="side" aria-label="Examples">
        <Sidebar current={doc ? docPathOf(doc) : pathOf(example)} />
      </nav>
      {doc ? (
        <main className="content" key={doc.slug}>
          <doc.Page section={route.file} />
        </main>
      ) : (
        <main className="content" key={example.slug}>
          <h1>{example.title}</h1>
          <Prose example={example} />
          {example.base && <StartsFrom base={example.base} />}
          {/* The tabs and what they show are one panel. Each tab stays mounted once it has been open, hidden under the
              others, so switching back is instant and the app keeps its state; Code and Source are drawn ahead, hidden
              (useMounted), so the first switch shows them at once. */}
          <div className="view">
            <div className="tabs" role="tablist" aria-label="View">
              <a role="tab" id="tab-app" aria-selected={tab === "app"} aria-controls="panel-app" href={`#/${example.slug}`}>
                App
              </a>
              {example.codebases.map((c) => (
                <a
                  key={c.dir}
                  role="tab"
                  id={`tab-source-${c.dir}`}
                  aria-selected={tab === "code" && c === open}
                  aria-controls={`panel-source-${c.dir}`}
                  href={`#/${example.slug}/${(c === open && route.file ? current : c.main).path}`}
                >
                  {example.codebases.length > 1 ? `${c.label} Code` : "Code"}
                </a>
              ))}
              <a role="tab" id="tab-transcript" aria-selected={tab === "source"} aria-controls="panel-transcript" href={`#/${example.slug}/source`}>
                Source
              </a>
            </div>
            <section className="pane app-pane" id="panel-app" role="tabpanel" aria-labelledby="tab-app" hidden={tab !== "app"}>
              <div className="app-body">
                <HostBoundary>
                  <Host example={example} />
                </HostBoundary>
              </div>
            </section>
            {example.codebases
              .filter((c) => opened.has(`${example.slug}:code:${c.dir}`))
              .map((c) => (
                <div key={c.dir} className="pane-slot" hidden={!(tab === "code" && c === open)}>
                  <Suspense fallback={<section className="pane source-pane" />}>
                    <Source slug={example.slug} codebase={c} file={c === open ? current : (lastFile.current.get(`${example.slug}:${c.dir}`) ?? c.main)} />
                  </Suspense>
                </div>
              ))}
            {opened.has(`${example.slug}:source`) &&
              (example.prompt || example.trajectory ? (
                <section className="pane transcript-pane" id="panel-transcript" role="tabpanel" aria-labelledby="tab-transcript" hidden={tab !== "source"}>
                  <Suspense fallback={<div className="transcript-scroll" />}>
                    <Transcript prompt={example.prompt} trajectory={example.trajectory} />
                  </Suspense>
                </section>
              ) : (
                <section className="pane empty-pane" id="panel-transcript" role="tabpanel" aria-labelledby="tab-transcript" hidden={tab !== "source"}>
                  <p className="muted">No source for this example yet: the prompt it was made from and the agent's run aren't kept with it.</p>
                </section>
              ))}
          </div>
        </main>
      )}
    </div>
  );
}

type Tab = "app" | "code" | "source";

/**
 * The tabs mounted so far, by example: the one open now, and the Code and Source tabs of an example once the page has
 * painted and the browser is idle, drawn hidden then, so even the first switch to them shows them at once. A tab
 * once mounted stays mounted.
 */
function useMounted(now: string, example: Example): Set<string> {
  const [mounted, setMounted] = useState(() => new Set([now]));
  const add = (keys: string[]) => setMounted((before) => (keys.every((k) => before.has(k)) ? before : new Set([...before, ...keys])));
  if (!mounted.has(now)) add([now]);
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 200));
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const id = idle(() => add([`${example.slug}:code:${example.codebases[0].dir}`, `${example.slug}:source`]));
    return () => cancel(id);
  }, [example]);
  return mounted.has(now) ? mounted : new Set([...mounted, now]);
}

/** What an agent made the example from: one of the gallery's own bases, or a repository folder at a commit, linked. */
function StartsFrom({ base }: { base: Base }) {
  if (!base.url || !base.commit) {
    return (
      <p className="muted starts-from">
        Starts from <code>{base.path}</code>, a minimal app of the gallery's own; the Code tab highlights what the agent changed.
      </p>
    );
  }
  const repo = base.url.replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");
  return (
    <p className="muted starts-from">
      Starts from{" "}
      <a href={`${base.url.replace(/\.git$/, "")}/tree/${base.commit}${base.path && `/${base.path}`}`}>
        {repo}
        {base.path && `/${base.path}`}
      </a>{" "}
      at <code>{base.commit.slice(0, 7)}</code>; the Code tab highlights what the agent changed.
    </p>
  );
}

/** The example's own host page, or for an app alone the gallery's: the app's bundle, as <AppOSApp> embeds it. */
function Host({ example }: { example: Example }) {
  if (!example.host) return <AppOSApp src={`/apps/${example.slug}.wbn`} style={{ flex: 1 }} />;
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

class HostBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    return this.state.error ? <p className="error pad">{this.state.error.message}</p> : this.props.children;
  }
}

/** README prose: paragraphs and "- " lists, with `code` and [links](url). A relative link opens that file. */
function Prose({ example }: { example: Example }) {
  const blocks = example.body.split(/\n\s*\n/).filter((b) => b.trim());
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
  return text.split(/(`[^`]+`|\[[^\]]+\]\([^)]+\))/).map((part, i) => {
    if (part.startsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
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
