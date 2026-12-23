// Artifacts' page: a person's library, every artifact an agent made for them. In the kit's Panels: the newest ones in
// the sidebar; the library in the middle, a search, the kinds, and each artifact as a picture of itself or a row; and
// an open artifact in the library's place, running, with its code in the right panel. The list and the commands are
// the file's Statewire host's (backend/src/host.ts), over cloudTransport, and an artifact's HTML is asked for when it
// is shown: an agent's artifact is here the moment it is made. Nothing is kept here. Drawn with the kit (alto-ui/kit,
// .claude/skills/alto-app/design.md).
import "./styles.css";
import { Add01Icon, ArrowLeft01Icon, ChartHistogramIcon, Delete02Icon, Edit02Icon, File02Icon, Globe02Icon, GridViewIcon, Image01Icon, Layers01Icon, LayoutTable01Icon, LeftToRightListBulletIcon, MoreHorizontalIcon, Presentation01Icon, PuzzleIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { ago } from "alto-ui/ago";
import { AppName } from "alto-ui/app-name";
import { findByName } from "alto-ui/find";
import { radioKeys } from "alto-ui/keys";
import { type AnyIcon, ChoiceField, Confirm, Dialog, Icon, IconButton, Item, Menu, Segments, Sidebar, SidebarItem, SidebarSection, Skeleton, SkeletonReveal, Toasts, Waiting, type Toast } from "alto-ui/kit";
import { Code, CopyButton } from "alto-ui/kit/code";
import { Panels, usePanels } from "alto-ui/kit/panels";
import { useCanWrite } from "alto-ui/live";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire, type Statewire } from "statewire";
import type { Artifact, Commands, Page as Html, State } from "../backend/src/host";
import { KINDS, type Kind } from "../backend/src/kinds";

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

/** Each kind as a person reads it: one of it, its tab, and its icon. */
const KIND: Record<Kind, { one: string; many: string; icon: AnyIcon }> = {
  image: { one: "Image", many: "Images", icon: Image01Icon },
  doc: { one: "Doc", many: "Docs", icon: File02Icon },
  widget: { one: "Widget", many: "Widgets", icon: PuzzleIcon },
  slides: { one: "Slides", many: "Slides", icon: Presentation01Icon },
  sheet: { one: "Sheet", many: "Sheets", icon: LayoutTable01Icon },
  data: { one: "Data", many: "Data", icon: ChartHistogramIcon },
  site: { one: "Site", many: "Sites", icon: Globe02Icon },
};
type Tab = Kind | "all";
const TABS: Tab[] = ["all", ...KINDS];
type View = "grid" | "list";
const VIEWS = [
  { value: "grid" as const, label: "Grid", icon: GridViewIcon },
  { value: "list" as const, label: "List", icon: LeftToRightListBulletIcon },
];

/** How many of the newest artifacts the sidebar lists. */
const RECENT = 30;
/** Past this many characters the code shows in ink alone: coloring that much holds the page up. */
const MAX_COLORED = 100_000;

/** A command as the page shows it before the library answers. A new artifact waits for its answer: its HTML is the library's to keep. */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  const artifact = draft.artifacts.find((a) => a.id === command.params[0]);
  if (command.method === "rename") {
    if (artifact) artifact.title = command.params[1].replace(/\s+/g, " ").trim();
  } else if (command.method === "remove") draft.artifacts = draft.artifacts.filter((a) => a !== artifact);
}

/** An artifact's HTML, asked for when `wanted`, and again when the artifact is written. While a newer one comes, the one before stays. */
function useHtml(worker: LiveWorker, artifact: Artifact | undefined, wanted = true): { html?: string; failed?: string; retry: () => void } {
  const [got, setGot] = useState<{ id: string; html?: string; failed?: string }>();
  const [again, setAgain] = useState(0);
  const id = wanted ? artifact?.id : undefined;
  const version = artifact?.version;
  useEffect(() => {
    if (!id) return;
    let current = true;
    worker.call<Html | null>("page", id).then(
      (page) => current && setGot({ id, html: page?.html }),
      (e: unknown) => current && setGot((now) => ({ id, html: now?.id === id ? now.html : undefined, failed: errorText(e) })),
    );
    return () => void (current = false);
  }, [worker, id, version, again]);
  return { ...(got?.id === id && got), retry: () => setAgain((n) => n + 1) };
}

/**
 * An artifact, running. It is code this app doesn't trust, so it runs in the sandboxed frame inside /frame.html
 * (public/frame.html says why there are two), and this page only writes it in there. `still`: a picture of it, which
 * takes no press and no key, and loads once it is near the screen: `onNear` says that it is.
 */
function Frame({ html, title, still, onNear }: { html: string | undefined; title: string; still?: boolean; onNear?: () => void }) {
  const outer = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const inner = loaded && html !== undefined ? outer.current?.contentDocument?.querySelector("iframe") : undefined;
    if (inner) inner.srcdoc = html!;
  }, [loaded, html]);
  return <iframe ref={outer} className="frame" title={title} src="/frame.html" {...(still && { loading: "lazy", tabIndex: -1 })} onLoad={() => (setLoaded(true), onNear?.())} />;
}

/** An artifact's picture in the library: the artifact itself, small, as a page standing in its tile. */
function Picture({ worker, artifact }: { worker: LiveWorker; artifact: Artifact }) {
  const [near, setNear] = useState(false);
  const { html } = useHtml(worker, artifact, near);
  return (
    <div className="art-tile" aria-hidden inert>
      <div className="art-page">
        <Frame still html={html} title="" onNear={() => setNear(true)} />
      </div>
    </div>
  );
}

/** What the library shows, as the person left it: it is still so on the way back from an artifact. */
type Looking = { tab: Tab; view: View; query: string };

/** The library: its name, a search and Create, the kinds, then the artifacts as pictures of themselves or as rows. */
function Gallery({ worker, artifacts, looking, look, onOpen, onCreate, menu }: { worker: LiveWorker; artifacts: Artifact[]; looking: Looking; look: (next: Partial<Looking>) => void; onOpen: (id: string) => void; onCreate?: () => void; menu?: (artifact: Artifact) => ReactNode }) {
  const { tab, view, query } = looking;
  const shown = findByName(tab === "all" ? artifacts : artifacts.filter((a) => a.kind === tab), query, (a) => a.title);
  const at = TABS.indexOf(tab);
  return (
    <main className="library">
      <div className="library-column">
        <header className="library-head">
          <div className="library-title">
            <h1>
              <AppName />
            </h1>
            <p>Everything your chats have made, in one place.</p>
          </div>
          <div className="library-tools">
            <label className="field library-search">
              <Icon name={Search01Icon} />
              <input role="searchbox" aria-label="Search artifacts" placeholder="Search artifacts" autoComplete="off" spellCheck={false} enterKeyHint="search" value={query} onChange={(e) => look({ query: e.target.value })} />
            </label>
            {onCreate && (
              <button type="button" className="solid-btn" onClick={onCreate}>
                <Icon name={Add01Icon} />
                Create
              </button>
            )}
          </div>
        </header>
        <div className="library-bar">
          <div className="kinds" role="radiogroup" aria-label="Kind" onKeyDown={(e) => radioKeys(e, (i) => look({ tab: TABS[i]! }))}>
            {TABS.map((one, i) => (
              <button key={one} type="button" role="radio" tabIndex={i === at ? 0 : -1} aria-checked={one === tab} onClick={() => look({ tab: one })}>
                {one === "all" ? "All" : KIND[one].many}
              </button>
            ))}
          </div>
          <Segments label="View" value={view} options={VIEWS} onChange={(next) => look({ view: next })} />
        </div>
        {!shown.length ? (
          <div className="library-none">
            <p>
              {query.trim()
                ? `Nothing here is named “${query.trim()}”.`
                : tab !== "all"
                  ? `No ${KIND[tab].many.toLowerCase()} yet.`
                  : onCreate
                    ? "Nothing here yet. Bring your agent in from Alto's top bar: tap an agent pinned there and ask it to make something. What it makes shows up here."
                    : "Nothing here yet."}
            </p>
          </div>
        ) : view === "grid" ? (
          <ul className="arts">
            {shown.map((a) => (
              <li key={a.id} className="art">
                <Picture worker={worker} artifact={a} />
                <button type="button" className="art-name" onClick={() => onOpen(a.id)}>
                  {a.title}
                </button>
                {menu && <div className="art-more">{menu(a)}</div>}
              </li>
            ))}
          </ul>
        ) : (
          <ul className="art-rows">
            {shown.map((a) => (
              <li key={a.id} className="art-row">
                <span className="art-kind">
                  <Icon name={KIND[a.kind].icon} />
                </span>
                <span className="art-words">
                  <button type="button" className="art-name" onClick={() => onOpen(a.id)}>
                    {a.title}
                  </button>
                  <small>
                    {KIND[a.kind].one} · {ago(a.at)}
                  </small>
                </span>
                {menu && <div className="art-more">{menu(a)}</div>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}

/** The sidebar: the library, then the newest artifacts. On a phone it is a sheet, which a row picked there closes. */
function Recents({ artifacts, open, onOpen, menu }: { artifacts: Artifact[]; open?: string; onOpen: (id?: string) => void; menu?: (artifact: Artifact) => ReactNode }) {
  const { closeSheet } = usePanels();
  const go = (id?: string) => (onOpen(id), closeSheet());
  return (
    <Sidebar
      label="Artifacts"
      nav={
        <SidebarItem icon={Layers01Icon} selected={!open} onClick={() => go()}>
          All artifacts
        </SidebarItem>
      }
    >
      {artifacts.length > 0 && (
        <SidebarSection label="Recents">
          {artifacts.slice(0, RECENT).map((a) => (
            <SidebarItem key={a.id} selected={a.id === open} onClick={() => go(a.id)} end={menu?.(a)}>
              {a.title}
            </SidebarItem>
          ))}
        </SidebarSection>
      )}
    </Sidebar>
  );
}

/** What is asked before an artifact is made, renamed or removed. */
type Asking = { open: boolean; artifact?: Artifact };

function Library({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const canEdit = useCanWrite(worker);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const say = (e: unknown) => setToasts([{ id: Date.now(), text: errorText(e), problem: true }]);
  /** The artifact shown in the library's place, by its id. */
  const [open, setOpen] = useState<string>();
  const [looking, setLooking] = useState<Looking>({ tab: "all", view: "grid", query: "" });
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<{ title: string; kind: Kind; html: string }>({ title: "", kind: "site", html: "" });
  const [naming, setNaming] = useState<Asking & { title: string }>({ open: false, title: "" });
  const [removing, setRemoving] = useState<Asking>({ open: false });
  const sending = useRef(false);
  const artifacts = state && [...state.artifacts].sort((a, b) => b.at - a.at || a.title.localeCompare(b.title));
  // One that someone removed while it was shown gives its place back to the library.
  const shown = artifacts?.find((a) => a.id === open);
  const page = useHtml(worker, shown);

  if (!artifacts) return <Waiting connection={connection} worker={worker} what="library" />;

  /** One at a time: a second press while the library answers would send it twice. */
  async function once(work: () => Promise<unknown>) {
    if (sending.current) return;
    sending.current = true;
    try {
      await work();
    } catch (e) {
      say(e);
    } finally {
      sending.current = false;
    }
  }
  const create = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.title.trim() || !draft.html.trim()) return;
    void once(async () => {
      const id = crypto.randomUUID();
      await commands.create(id, draft.title, draft.kind, draft.html);
      setCreating(false);
      setDraft({ title: "", kind: draft.kind, html: "" });
      setOpen(id);
    });
  };
  const rename = (e: FormEvent) => {
    e.preventDefault();
    if (!naming.title.trim()) return;
    void once(async () => {
      await commands.rename(naming.artifact!.id, naming.title);
      setNaming((now) => ({ ...now, open: false }));
    });
  };
  const menu = canEdit
    ? (artifact: Artifact) => (
        <Menu label={artifact.title} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}>
          <Item icon={Edit02Icon} onSelect={() => setNaming({ open: true, artifact, title: artifact.title })}>
            Rename
          </Item>
          <Item icon={Delete02Icon} onSelect={() => setRemoving({ open: true, artifact })}>
            Remove
          </Item>
        </Menu>
      )
    : undefined;

  return (
    <>
      <Panels
        headers={{
          left: (
            <span>
              <AppName />
            </span>
          ),
          main: (
            <>
              {shown && <IconButton icon={ArrowLeft01Icon} label="All artifacts" onClick={() => setOpen(undefined)} />}
              <span className="fills" role={shown && "heading"} aria-level={shown && 1}>
                {shown?.title}
              </span>
              {!canEdit && <small className="view-only">View only</small>}
              {shown && menu?.(shown)}
            </>
          ),
          right: (
            <>
              <span className="fills">Code</span>
              {shown && page.html !== undefined && <CopyButton text={page.html} label="Copy code" />}
            </>
          ),
        }}
        sizes={{ left: ["15rem", "10rem", "24rem"] }}
        left={<Recents artifacts={artifacts} open={shown?.id} onOpen={setOpen} menu={menu} />}
        right={
          // Always there, so the panel keeps its place and its size from one artifact to the next.
          shown && page.html !== undefined ? (
            <Code bare title={`${shown.title}: HTML`} code={page.html} language={page.html.length <= MAX_COLORED ? "html" : ""} />
          ) : (
            <div className="alone">
              <p>{shown ? "" : "Open an artifact to see its code here."}</p>
            </div>
          )
        }
      >
        {!shown ? (
          <Gallery worker={worker} artifacts={artifacts} looking={looking} look={(next) => setLooking((now) => ({ ...now, ...next }))} onOpen={setOpen} onCreate={canEdit ? () => setCreating(true) : undefined} menu={menu} />
        ) : page.html === undefined && page.failed ? (
          <div className="alone" role="alert">
            <p>{page.failed}</p>
            <button type="button" className="outline-btn" onClick={page.retry}>
              Try again
            </button>
          </div>
        ) : (
          <SkeletonReveal loading={page.html === undefined} skeleton={<Skeleton width="100%" height="100%" radius={0} />}>
            <Frame key={shown.id} html={page.html} title={shown.title} />
          </SkeletonReveal>
        )}
      </Panels>
      <Dialog
        open={creating}
        onOpenChange={setCreating}
        title="New artifact"
        about="Paste a page's HTML: one document, with its CSS and scripts in it. An agent you bring in from Alto's top bar adds what it makes by itself."
        width={520}
        foot={
          <>
            <button type="button" className="outline-btn" onClick={() => setCreating(false)}>
              Cancel
            </button>
            <button type="submit" form="new-artifact" className="solid-btn" disabled={!draft.title.trim() || !draft.html.trim()}>
              Create
            </button>
          </>
        }
      >
        <form id="new-artifact" className="fields" onSubmit={create}>
          <label className="panel-named">
            <span>Title</span>
            <span className="field">
              <input autoComplete="off" value={draft.title} onChange={(e) => setDraft((now) => ({ ...now, title: e.target.value }))} />
            </span>
          </label>
          <div className="panel-named">
            <span>Kind</span>
            <ChoiceField label="Kind" value={draft.kind} options={KINDS.map((kind) => ({ value: kind, label: KIND[kind].one, icon: KIND[kind].icon }))} onChange={(kind) => setDraft((now) => ({ ...now, kind }))} />
          </div>
          <label className="panel-named">
            <span>HTML</span>
            <span className="field">
              <textarea className="html" spellCheck={false} autoCapitalize="off" autoCorrect="off" value={draft.html} onChange={(e) => setDraft((now) => ({ ...now, html: e.target.value }))} />
            </span>
          </label>
        </form>
      </Dialog>
      <Dialog
        open={naming.open}
        onOpenChange={(next) => setNaming((now) => ({ ...now, open: next }))}
        title={`Rename ${naming.artifact?.title ?? "this artifact"}`}
        foot={
          <>
            <button type="button" className="outline-btn" onClick={() => setNaming((now) => ({ ...now, open: false }))}>
              Cancel
            </button>
            <button type="submit" form="name-artifact" className="solid-btn" disabled={!naming.title.trim()}>
              Rename
            </button>
          </>
        }
      >
        <form id="name-artifact" onSubmit={rename}>
          <label className="panel-named">
            <span>Title</span>
            <span className="field">
              <input autoComplete="off" value={naming.title} onChange={(e) => setNaming((now) => ({ ...now, title: e.target.value }))} />
            </span>
          </label>
        </form>
      </Dialog>
      <Confirm open={removing.open} onOpenChange={(next) => setRemoving((now) => ({ ...now, open: next }))} title={`Remove ${removing.artifact?.title ?? "this artifact"}?`} action="Remove" onAction={() => commands.remove(removing.artifact!.id).catch(say)}>
        It's gone for everyone on the library.
      </Confirm>
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  if (worker) return <Library worker={worker} />;
  return (
    <div className="alone" role="alert">
      <p>{problem}</p>
    </div>
  );
}

/** The library Alto opened the app on, or one the person picks. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Artifacts" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Artifacts from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open Artifacts from Alto's Home." };
  try {
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
