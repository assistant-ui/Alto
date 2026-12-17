import { AppOSApp } from "@assistant-ui/appos-host/react";
import { Component, Fragment, lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Base } from "../scripts/base.ts";
import { examples, linkHref, type Example, type HostModule } from "./examples.ts";
import { DOCS, DOCS_AREA } from "./Docs.tsx";
import { markdownHtml } from "./markdown.ts";
import { docPathOf, pathOf, Sidebar } from "./Sidebar.tsx";

const Source = lazy(() => import("./Source.tsx"));
const Trajectory = lazy(() => import("./Trajectory.tsx"));

// The route is the hash: #/<slug>, #/<slug>/<file path> to open one file ("#/hello/app/vite.config.ts",
// "#/ai/host/src/host.tsx"), or #/<slug>/trajectory and #/<slug>/prompt for those tabs. A Docs page is #/<its slug>, or #/<its slug>/<a heading's id>: #/what-is-appos, #/signing/keys (gallery/Docs.tsx).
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
// Trajectory (the agent run that built the example, drawn with atif-ui) and Prompt (what it was built from), each an
// empty state for an example that doesn't keep it.
export function App() {
  const route = useRoute();
  const doc = DOCS.find((d) => d.slug === route.slug);
  const example = examples.find((e) => e.slug === route.slug) ?? examples[0];
  const files = example.codebases.flatMap((c) => c.files);
  const current = files.find((f) => f.path === route.file) ?? example.codebases[0].main;
  const open = example.codebases.find((c) => c.files.includes(current))!;
  const tab: Tab = route.file === "trajectory" || route.file === "prompt" ? route.file : route.file ? "code" : "app";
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
                aria-controls="panel-source"
                href={`#/${example.slug}/${(c === open && route.file ? current : c.main).path}`}
              >
                {example.codebases.length > 1 ? `${c.label} Code` : "Code"}
              </a>
            ))}
            <a role="tab" id="tab-trajectory" aria-selected={tab === "trajectory"} aria-controls="panel-trajectory" href={`#/${example.slug}/trajectory`}>
              Trajectory
            </a>
            <a role="tab" id="tab-prompt" aria-selected={tab === "prompt"} aria-controls="panel-prompt" href={`#/${example.slug}/prompt`}>
              Prompt
            </a>
          </div>
          {/* The app stays mounted under the other tabs, so it keeps its state while you read its code. */}
          <section className="pane app-pane" id="panel-app" role="tabpanel" aria-labelledby="tab-app" hidden={tab !== "app"}>
            <div className="app-body">
              <HostBoundary>
                <Host example={example} />
              </HostBoundary>
            </div>
          </section>
          {tab === "code" && (
            <Suspense fallback={<p className="muted pad">Loading…</p>}>
              <Source key={open.dir} slug={example.slug} codebase={open} file={current} />
            </Suspense>
          )}
          {tab === "trajectory" &&
            (example.trajectory ? (
              <section className="pane trajectory-pane" id="panel-trajectory" role="tabpanel" aria-labelledby="tab-trajectory">
                <Suspense fallback={<p className="muted pad">Loading…</p>}>
                  <Trajectory load={example.trajectory} />
                </Suspense>
              </section>
            ) : (
              <Empty tab="trajectory">No trajectory for this example yet: the agent run that built it isn't kept with it.</Empty>
            ))}
          {tab === "prompt" &&
            (example.prompt ? (
              <section className="pane prompt-pane" id="panel-prompt" role="tabpanel" aria-labelledby="tab-prompt">
                <Prompt load={example.prompt} />
              </section>
            ) : (
              <Empty tab="prompt">No prompt for this example yet: the prompt it was built from isn't kept with it.</Empty>
            ))}
        </main>
      )}
    </div>
  );
}

type Tab = "app" | "code" | "trajectory" | "prompt";

function Empty({ tab, children }: { tab: "trajectory" | "prompt"; children: ReactNode }) {
  return (
    <section className="pane empty-pane" id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
      <p className="muted">{children}</p>
    </section>
  );
}

/** The repository folder an agent made the example from, at the commit it started from, linked. */
function StartsFrom({ base }: { base: Base }) {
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

/** What the agent that built the example was asked, as it was written. */
function Prompt({ load }: { load: () => Promise<string> }) {
  const [text, setText] = useState<string>();
  useEffect(() => {
    let live = true;
    load().then((t) => live && setText(t));
    return () => {
      live = false;
    };
  }, [load]);
  if (text === undefined) return <p className="muted pad">Loading…</p>;
  return <article className="doc" dangerouslySetInnerHTML={{ __html: markdownHtml(text) }} />;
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
