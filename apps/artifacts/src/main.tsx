// Artifacts' page. Every artifact is a file of its own (alto.extension), and the app draws its own start page
// (alto.startPage). Both in the kit's Panels:
//
//   With no file, the start page: the person's artifacts, which are their files of this app (alto.files.list). The
//     folders they are in and the newest ones in the sidebar; in the middle a search, Create (a menu of the kinds, and
//     a file from this device), the kinds, and each artifact as a picture of itself or a row. One opens in its own tab.
//   On a file: the artifact, running, with its code in the right panel. A new file holds none, and says how to make it.
//
// An artifact's state and commands are its file's Statewire host's (backend/src/host.ts), over cloudTransport, and its
// HTML is asked for when it is shown: an agent's write is here the moment it is made. Nothing is kept here. Drawn with
// the kit (alto-ui/kit, .claude/skills/alto-app/design.md).
import "./styles.css";
import { Add01Icon, ChartHistogramIcon, DashboardSquare01Icon, Delete02Icon, Edit02Icon, File02Icon, Folder01Icon, FolderTransferIcon, GameController03Icon, Globe02Icon, GridViewIcon, Image01Icon, Layers01Icon, LayoutTable01Icon, LeftToRightListBulletIcon, MoreHorizontalIcon, Presentation01Icon, PuzzleIcon, Search01Icon, Upload01Icon, Video01Icon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type AppFile, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { ago } from "alto-ui/ago";
import { AppName } from "alto-ui/app-name";
import { findByName } from "alto-ui/find";
import { radioKeys } from "alto-ui/keys";
import { type AnyIcon, Dialog, Icon, IconButton, Item, Line, Menu, Segments, Sidebar, SidebarItem, SidebarSection, Skeleton, SkeletonReveal, Sub, Toasts, Waiting, type Toast } from "alto-ui/kit";
import { Code, CopyButton } from "alto-ui/kit/code";
import { Panels, usePanels } from "alto-ui/kit/panels";
import { useCanWrite } from "alto-ui/live";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import type { Artifact, Commands, Page as Html, State } from "../backend/src/host";
import { cleanTitle, htmlProblem, KINDS, MAX_CHARS, MAX_TITLE, titleProblem, type Kind } from "../backend/src/kinds";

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
  app: { one: "App", many: "Apps", icon: DashboardSquare01Icon },
  game: { one: "Game", many: "Games", icon: GameController03Icon },
  video: { one: "Video", many: "Videos", icon: Video01Icon },
};
/** An artifact's kind; one a newer build added is a site until this page is that build. */
const kindOf = ({ kind }: Artifact) => KIND[kind] ?? KIND.site;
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

const escaped = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** One document around what a file holds, filling the frame. */
const around = (title: string, body: string, style = "") =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escaped(title)}</title><style>html,body{height:100%;margin:0}body{display:grid;place-items:center}${style}</style></head><body>${body}</body></html>`;

/** A file's bytes as a data: address, which a document can show with nothing else to load. */
const dataUrl = (file: File) =>
  new Promise<string>((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => failed(reader.error);
    reader.readAsDataURL(file);
  });

/** What an artifact is made of: Create's form, or a file from this device. */
type Draft = { title: string; kind: Kind; html: string };
/** Throws, in words for the person, for one a file wouldn't keep: asked before a file is made for it, which would stay behind empty. */
function check({ title, html }: Draft) {
  const problem = titleProblem(title) ?? htmlProblem(html);
  if (problem) throw new Error(problem.message);
}

/**
 * A file from this device as an artifact: a page as it is, a picture or a video in a page that shows it, and any other
 * text in a page to read. Throws, in words for the person, for a file that is none of those or too big to keep.
 */
async function fromFile(file: File): Promise<Draft> {
  const title = [...cleanTitle(file.name.replace(/\.[^.]+$/, "") || file.name)].slice(0, MAX_TITLE).join("").trim();
  const type = file.type;
  let made: { kind: Kind; html: string };
  if (type === "text/html" || /\.html?$/i.test(file.name)) made = { kind: "site", html: await file.text() };
  else if (type.startsWith("image/")) made = { kind: "image", html: around(title, `<img alt="${escaped(title)}" src="${await dataUrl(file)}">`, "img{max-width:100%;max-height:100%}") };
  else if (type.startsWith("video/")) made = { kind: "video", html: around(title, `<video controls src="${await dataUrl(file)}"></video>`, "body{background:#000}video{max-width:100%;max-height:100%}") };
  else if (type.startsWith("text/") || type === "application/json" || /\.(md|txt|csv|json)$/i.test(file.name)) made = { kind: "doc", html: around(title, `<pre>${escaped(await file.text())}</pre>`, "body{display:block}pre{margin:0;padding:24px;font:13px/1.5 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere}") };
  else throw new Error(`${file.name} isn't a page, a picture, a video or text. Those are what an artifact can be made from.`);
  if (made.html.length > MAX_CHARS) throw new Error(`${file.name} is too big for an artifact: a picture or a video fits up to about 370 KB, and a page or text up to 500 KB.`);
  return { title, ...made };
}

/** An artifact's HTML, asked of its file when `wanted`, and again when it is written (`version`). While a newer one comes, the one before stays. */
function useHtml(worker: LiveWorker | undefined, version: string | undefined, wanted = true): { html?: string; version?: string; failed?: string; retry: () => void } {
  const [got, setGot] = useState<{ html?: string; version?: string; failed?: string }>();
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!worker || !wanted) return;
    let current = true;
    worker.call<Html | null>("page").then(
      (page) => current && setGot({ html: page?.html, version: page?.version }),
      (e: unknown) => current && setGot((now) => ({ ...now, failed: errorText(e) })),
    );
    return () => void (current = false);
  }, [worker, version, wanted, again]);
  return { ...got, retry: () => setAgain((n) => n + 1) };
}

/** What a page shows by itself: each of these, though no text is in it. A canvas is drawn by a script, so it isn't one. */
const SHOWS = "img, svg :not(defs, defs *, title), video, input, textarea, select, button, progress, meter, hr";

/** Whether anything shows of a page whose scripts don't run, where its picture is of. A <noscript>'s words are only about that. */
function showsAnything(page: Document): boolean {
  const { innerHeight = 0, innerWidth = 0 } = page.defaultView ?? {};
  for (const el of [...page.querySelectorAll<HTMLElement>("body *")].slice(0, 5000)) {
    if (el.closest("noscript, script, style, template") || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const { top, left, right, bottom, width, height } = el.getBoundingClientRect();
    if (!width || !height || bottom <= 0 || right <= 0 || top >= innerHeight || left >= innerWidth) continue;
    if (el.matches(SHOWS) || [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.nodeValue!.trim())) return true;
    const { backgroundImage, backgroundColor } = page.defaultView!.getComputedStyle(el);
    if (backgroundImage !== "none" || !/^(transparent|rgba\(.*, 0\))$/.test(backgroundColor)) return true;
  }
  return false;
}

/**
 * An artifact, running. It is code this app doesn't trust, so it runs in the sandboxed frame inside /frame.html
 * (public/frame.html says why there are two), and this page only writes it in there. A frame has an origin of its own but
 * not a thread: a script that never ends holds this page up too. So scripts run only in the artifact a person opened.
 * `still`: a picture of it, with no script, which takes no press and no key, and loads once it is near the screen:
 * `onNear` says that it is, and `onBlank` that nothing shows without its scripts. `onStart`, `onLoaded`: it is about to
 * run, and it has loaded.
 */
function Frame({ html, title, still, onNear, onBlank, onStart, onLoaded }: { html: string | undefined; title: string; still?: boolean; onNear?: () => void; onBlank?: () => void; onStart?: () => void; onLoaded?: () => void }) {
  const outer = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const inner = loaded && html !== undefined ? outer.current?.contentDocument?.querySelector("iframe") : undefined;
    if (!inner) return;
    // A picture is on this page's origin, so that it can be looked at. Never with allow-scripts: together they are no sandbox.
    inner.setAttribute("sandbox", still ? "allow-same-origin" : "allow-scripts allow-forms");
    inner.onload = still ? () => inner.contentDocument && !showsAnything(inner.contentDocument) && onBlank?.() : () => onLoaded?.();
    onStart?.();
    inner.srcdoc = html!;
  }, [loaded, html]);
  return <iframe ref={outer} className="frame" title={title} src="/frame.html" {...(still && { loading: "lazy", tabIndex: -1 })} onLoad={() => (setLoaded(true), onNear?.())} />;
}

/** Which text of an artifact (its version) was started in this window and hasn't let the page go on yet: known after a reload of it, and to no other window, which starts it too. */
const STARTED = "artifact-started:";
const started = {
  has(version: string) {
    try {
      return sessionStorage.getItem(STARTED + version) !== null;
    } catch {
      return false;
    }
  },
  set(version: string, on: boolean) {
    try {
      if (on) sessionStorage.setItem(STARTED + version, "1");
      else sessionStorage.removeItem(STARTED + version);
    } catch {
      // No storage here: then it runs each time.
    }
  },
};
/** How long the page has to go on after an artifact loaded before it counts as running. */
const RUNS_MS = 1000;

/**
 * The open artifact. One that held the page up when it last ran here waits for a press, so that a reload doesn't bring the
 * same stop back: its code, its agent and Alto around it are in reach. Written again, it runs as any other.
 */
function Running({ html, version, title }: { html: string | undefined; version: string; title: string }) {
  const [pressed, setPressed] = useState<string>();
  // Asked once a version: this page's own start of it is no stop.
  const [stopped, setStopped] = useState(() => ({ version, was: started.has(version) }));
  if (stopped.version !== version) setStopped({ version, was: started.has(version) });
  const run = html !== undefined && (!stopped.was || pressed === version);
  useEffect(() => {
    if (!run) return;
    const runs = () => started.set(version, false);
    addEventListener("pagehide", runs);
    return () => (removeEventListener("pagehide", runs), runs());
  }, [run, version]);
  if (html !== undefined && !run)
    return (
      <div className="alone">
        <p>This artifact stopped the page when it last ran.</p>
        <button type="button" className="outline-btn" onClick={() => setPressed(version)}>
          Run it anyway
        </button>
      </div>
    );
  return <Frame html={html} title={title} onStart={() => started.set(version, true)} onLoaded={() => setTimeout(() => started.set(version, false), RUNS_MS)} />;
}

/** Create's menu: the kinds, then a file from this device. */
function CreateMenu({ onKind, onFile }: { onKind: (kind: Kind) => void; onFile: (file: File) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <Menu
        label="Create"
        align="end"
        trigger={
          <button type="button" className="solid-btn">
            <Icon name={Add01Icon} />
            Create
          </button>
        }
      >
        {KINDS.map((kind) => (
          <Item key={kind} icon={KIND[kind].icon} onSelect={() => onKind(kind)}>
            {KIND[kind].one}
          </Item>
        ))}
        <Line />
        <Item icon={Upload01Icon} onSelect={() => picker.current?.click()}>
          Upload a file
        </Item>
      </Menu>
      <input
        ref={picker}
        type="file"
        hidden
        aria-label="File to upload"
        accept=".html,.htm,.md,.txt,.csv,.json,text/*,image/*,video/*"
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Emptied, so picking the same file again is a change too.
          e.target.value = "";
          if (file) onFile(file);
        }}
      />
    </>
  );
}

/** Create's form for an artifact of `kind`: its title and its HTML. Closed while there is no kind. `onMake`: whether it was made; what was refused stays in the form. */
function NewArtifact({ kind, onClose, onMake }: { kind: Kind | undefined; onClose: () => void; onMake: (draft: Draft) => Promise<boolean> }) {
  const [draft, setDraft] = useState({ title: "", html: "" });
  // The kind it was last opened for, so the title doesn't change while the dialog closes.
  const [last, setLast] = useState<Kind>("site");
  if (kind && kind !== last) setLast(kind);
  const ready = !!draft.title.trim() && !!draft.html.trim();
  return (
    <Dialog
      open={!!kind}
      onOpenChange={(open) => !open && onClose()}
      title={`New ${KIND[last].one.toLowerCase()}`}
      about="Paste a page's HTML: one document, with its CSS and scripts in it. An agent you bring in from Alto's top bar writes one by itself."
      width={520}
      foot={
        <>
          <button type="button" className="outline-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="new-artifact" className="solid-btn" disabled={!ready}>
            Create
          </button>
        </>
      }
    >
      <form
        id="new-artifact"
        className="fields"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (!ready || !kind) return;
          void onMake({ ...draft, kind }).then((made) => made && setDraft({ title: "", html: "" }));
        }}
      >
        <label className="panel-named">
          <span>Title</span>
          <span className="field">
            <input autoComplete="off" value={draft.title} onChange={(e) => setDraft((now) => ({ ...now, title: e.target.value }))} />
          </span>
        </label>
        <label className="panel-named">
          <span>HTML</span>
          <span className="field">
            <textarea className="html" spellCheck={false} autoCapitalize="off" autoCorrect="off" value={draft.html} onChange={(e) => setDraft((now) => ({ ...now, html: e.target.value }))} />
          </span>
        </label>
      </form>
    </Dialog>
  );
}

// --- The start page: the person's artifacts

/** One of the person's artifacts on the start page: its file, the LiveWorker it is read through, and what it holds (null: nothing yet). */
type Listed = { file: AppFile; worker?: LiveWorker; about?: Artifact | null };
const key = (a: Listed) => a.file.address;
/** When it last changed, for the order: as Alto has it, else as the artifact does. */
const changedAt = (a: Listed) => a.file.updatedAt ?? a.about?.at ?? 0;

/** An artifact's picture: the artifact itself, small and still, as a page standing in its tile. One that is empty without its scripts has its kind's icon there. */
function Picture({ artifact }: { artifact: Listed }) {
  const [near, setNear] = useState(false);
  const { html } = useHtml(artifact.worker, artifact.about?.version, near);
  /** The HTML that showed nothing. */
  const [blank, setBlank] = useState<string>();
  return (
    <div className="art-tile" aria-hidden inert>
      <div className="art-page">
        {html !== undefined && html === blank ? (
          <span className="art-blank">
            <Icon name={artifact.about ? kindOf(artifact.about).icon : File02Icon} size={24} />
          </span>
        ) : (
          <Frame still html={html} title="" onNear={() => setNear(true)} onBlank={() => setBlank(html)} />
        )}
      </div>
    </div>
  );
}

/** What the start page shows, as the person left it. `folder`: only what is in that folder of theirs. */
type Looking = { tab: Tab; view: View; query: string; folder?: string };

/** The artifacts, or one folder's: a name, a search and Create, the kinds, then each as a picture of itself or as a row. */
function Gallery({ artifacts, looking, look, onOpen, create, menu }: { artifacts: Listed[]; looking: Looking; look: (next: Partial<Looking>) => void; onOpen: (artifact: Listed) => void; create: ReactNode; menu: (artifact: Listed) => ReactNode }) {
  const { tab, view, query, folder } = looking;
  const inFolder = folder === undefined ? artifacts : artifacts.filter((a) => a.file.folder === folder);
  const shown = findByName(tab === "all" ? inFolder : inFolder.filter((a) => a.about?.kind === tab), query, (a) => a.file.name);
  const at = TABS.indexOf(tab);
  return (
    <main className="library">
      <div className="library-column">
        <header className="library-head">
          <div className="library-title">
            <h1>{folder === undefined ? <AppName /> : folder.split("/").at(-1)}</h1>
            <p>{folder === undefined ? "Everything your chats have made, in one place." : "A folder of yours."}</p>
          </div>
          <div className="library-tools">
            <label className="field library-search">
              <Icon name={Search01Icon} />
              <input role="searchbox" aria-label="Search artifacts" placeholder="Search artifacts" autoComplete="off" spellCheck={false} enterKeyHint="search" value={query} onChange={(e) => look({ query: e.target.value })} />
            </label>
            {create}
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
                  ? `No ${KIND[tab].many.toLowerCase()} ${folder === undefined ? "yet" : "in this folder"}.`
                  : folder !== undefined
                    ? "Nothing in this folder."
                    : "Nothing here yet. Make one with Create, or open a new artifact and bring your agent in from Alto's top bar: what it makes shows up here."}
            </p>
          </div>
        ) : view === "grid" ? (
          <ul className="arts">
            {shown.map((a) => (
              <li key={key(a)} className="art">
                <Picture artifact={a} />
                <button type="button" className="art-name" onClick={() => onOpen(a)}>
                  {a.file.name}
                </button>
                <div className="art-more">{menu(a)}</div>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="art-rows">
            {shown.map((a) => (
              <li key={key(a)} className="art-row">
                <span className="art-kind">
                  <Icon name={a.about ? kindOf(a.about).icon : File02Icon} />
                </span>
                <span className="art-words">
                  <button type="button" className="art-name" onClick={() => onOpen(a)}>
                    {a.file.name}
                  </button>
                  <small>{[a.about ? kindOf(a.about).one : "Empty", changedAt(a) ? ago(changedAt(a)) : ""].filter(Boolean).join(" · ")}</small>
                </span>
                <div className="art-more">{menu(a)}</div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}

/** The sidebar: all of them, the folders they are in, then the newest. On a phone it is a sheet, which a row picked there closes. */
function Places({ artifacts, folders, folder, onFolder, onOpen, menu }: { artifacts: Listed[]; folders: string[]; folder?: string; onFolder: (folder?: string) => void; onOpen: (artifact: Listed) => void; menu: (artifact: Listed) => ReactNode }) {
  const { closeSheet } = usePanels();
  const into = (to?: string) => (onFolder(to), closeSheet());
  return (
    <Sidebar
      label="Artifacts"
      nav={
        <SidebarItem icon={Layers01Icon} selected={folder === undefined} onClick={() => into()}>
          All artifacts
        </SidebarItem>
      }
    >
      {folders.length > 0 && (
        <SidebarSection label="Folders">
          {folders.map((f) => (
            <SidebarItem key={f} icon={Folder01Icon} selected={f === folder} onClick={() => into(f)}>
              {f}
            </SidebarItem>
          ))}
        </SidebarSection>
      )}
      {artifacts.length > 0 && (
        <SidebarSection label="Recents">
          {artifacts.slice(0, RECENT).map((a) => (
            <SidebarItem key={key(a)} onClick={() => (onOpen(a), closeSheet())} end={menu(a)}>
              {a.file.name}
            </SidebarItem>
          ))}
        </SidebarSection>
      )}
    </Sidebar>
  );
}

/** The person's artifacts: their files of this app, each asked what it holds. Read again when the page comes back in front, one read at a time. */
function useArtifacts(say: (e: unknown) => void): { artifacts?: Listed[]; failed?: string; reload: () => Promise<void> } {
  const [listed, setListed] = useState<{ artifacts?: Listed[]; failed?: string }>({});
  /** Each file's LiveWorker, by its id, kept from read to read: a new one would have every picture ask for its HTML again (useHtml). */
  const workers = useRef(new Map<string, LiveWorker>());
  const read = useCallback(async () => {
    try {
      const files = await alto.files.list();
      const artifacts = await Promise.all(
        files.map(async (file): Promise<Listed> => {
          if (!file.actor) return { file };
          // One that can't be asked is still listed, by its name.
          try {
            const worker = workers.current.get(file.actor) ?? (await alto.liveWorkers.open(file.actor));
            workers.current.set(file.actor, worker);
            return { file, worker, about: await worker.call<Artifact | null>("about") };
          } catch {
            return { file };
          }
        }),
      );
      setListed({ artifacts: artifacts.sort((a, b) => changedAt(b) - changedAt(a) || a.file.name.localeCompare(b.file.name)) });
    } catch (e) {
      setListed((now) => (now.artifacts ? (say(e), now) : { failed: errorText(e) }));
    }
  }, [say]);
  /** The read on its way, and whether something asked for one since: then one more follows, as it may have missed what changed. */
  const reading = useRef<{ done: Promise<void>; again: boolean }>(undefined);
  const reload = useCallback((): Promise<void> => {
    if (reading.current) {
      reading.current.again = true;
      return reading.current.done;
    }
    const now = { done: Promise.resolve(), again: true };
    now.done = (async () => {
      while (now.again) {
        now.again = false;
        await read();
      }
      reading.current = undefined;
    })();
    reading.current = now;
    return now.done;
  }, [read]);
  useEffect(() => {
    void reload();
    // Coming back tells of it twice, by both events: the read the first one started is new enough.
    const again = () => document.visibilityState === "visible" && !reading.current && void reload();
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => (window.removeEventListener("focus", again), document.removeEventListener("visibilitychange", again));
  }, [reload]);
  return { ...listed, reload };
}

function Start() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const say = useCallback((e: unknown) => setToasts([{ id: Date.now(), text: errorText(e), problem: true }]), []);
  const { artifacts, failed, reload } = useArtifacts(say);
  const [looking, setLooking] = useState<Looking>({ tab: "all", view: "grid", query: "" });
  const [making, setMaking] = useState<Kind>();
  const [naming, setNaming] = useState<{ open: boolean; artifact?: Listed; name: string }>({ open: false, name: "" });
  const sending = useRef(false);

  /** One at a time: a second press while Alto answers would send it twice. Then the list is read again. Whether it was done. */
  async function once(work: () => Promise<unknown>): Promise<boolean> {
    if (sending.current) return false;
    sending.current = true;
    try {
      await work();
      return true;
    } catch (e) {
      // Their own no to Alto's question is no problem.
      if (!(e instanceof CloudError && e.code === "cancelled")) say(e);
      return false;
    } finally {
      sending.current = false;
      void reload();
    }
  }
  const open = (artifact: Listed) => void alto.files.open(artifact.file.address).catch(say);
  /** A new file that holds `draft`, opened in its own tab. */
  const make = (draft: Draft) =>
    once(async () => {
      check(draft);
      const { id } = await alto.liveWorkers.create("Artifacts");
      await (await alto.liveWorkers.open(id)).call("fill", draft.title, draft.kind, draft.html);
      setMaking(undefined);
      const made = (await alto.files.list()).find((f) => f.actor === id);
      if (!made) throw new Error(`${draft.title} was made, but didn't open. Find it in your files.`);
      await alto.files.open(made.address);
    });
  const rename = (e: FormEvent) => {
    e.preventDefault();
    const { artifact, name } = naming;
    if (!artifact || !name.trim()) return;
    void once(async () => {
      const problem = titleProblem(name);
      if (problem) throw new Error(problem.message);
      // The file and its artifact have one name.
      const named = await alto.files.rename(artifact.file.address, cleanTitle(name), { from: artifact.file.name });
      if (artifact.about) await artifact.worker?.call("rename", named);
      setNaming((now) => ({ ...now, open: false }));
    });
  };

  if (!artifacts)
    return (
      <div className="alone" role={failed && "alert"}>
        <p>{failed}</p>
      </div>
    );

  const folders = [...new Set(artifacts.map((a) => a.file.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  // A folder with nothing left in it gives its place back to all of them.
  const folder = looking.folder !== undefined && folders.includes(looking.folder) ? looking.folder : undefined;
  const menu = (artifact: Listed) => (
    <Menu label={artifact.file.name} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}>
      <Item icon={Edit02Icon} onSelect={() => setNaming({ open: true, artifact, name: artifact.file.name })}>
        Rename
      </Item>
      {folders.length > 0 && (
        <Sub icon={FolderTransferIcon} label="Move to">
          <Item icon={Layers01Icon} checked={!artifact.file.folder} onSelect={() => void once(() => alto.files.move(artifact.file.address, "", { from: artifact.file.name }))}>
            No folder
          </Item>
          {folders.map((f) => (
            <Item key={f} icon={Folder01Icon} checked={artifact.file.folder === f} onSelect={() => void once(() => alto.files.move(artifact.file.address, f, { from: artifact.file.name }))}>
              {f}
            </Item>
          ))}
        </Sub>
      )}
      {/* Alto asks before it deletes, in its own words for what Delete does to this file. */}
      <Item icon={Delete02Icon} onSelect={() => void once(() => alto.files.delete(artifact.file.address, { from: artifact.file.name }))}>
        Delete
      </Item>
    </Menu>
  );

  return (
    <>
      <Panels
        headers={{
          left: (
            <span>
              <AppName />
            </span>
          ),
        }}
        sizes={{ left: ["15rem", "10rem", "24rem"] }}
        left={<Places artifacts={artifacts} folders={folders} folder={folder} onFolder={(to) => setLooking((now) => ({ ...now, folder: to }))} onOpen={open} menu={menu} />}
      >
        <Gallery
          artifacts={artifacts}
          looking={{ ...looking, folder }}
          look={(next) => setLooking((now) => ({ ...now, ...next }))}
          onOpen={open}
          menu={menu}
          create={<CreateMenu onKind={setMaking} onFile={(file) => void fromFile(file).then(make, say)} />}
        />
      </Panels>
      <NewArtifact kind={making} onClose={() => setMaking(undefined)} onMake={make} />
      <Dialog
        open={naming.open}
        onOpenChange={(next) => setNaming((now) => ({ ...now, open: next }))}
        title={`Rename ${naming.artifact?.file.name ?? "this artifact"}`}
        foot={
          <>
            <button type="button" className="outline-btn" onClick={() => setNaming((now) => ({ ...now, open: false }))}>
              Cancel
            </button>
            <button type="submit" form="name-artifact" className="solid-btn" disabled={!naming.name.trim()}>
              Rename
            </button>
          </>
        }
      >
        <form id="name-artifact" onSubmit={rename}>
          <label className="panel-named">
            <span>Name</span>
            <span className="field">
              <input autoComplete="off" value={naming.name} onChange={(e) => setNaming((now) => ({ ...now, name: e.target.value }))} />
            </span>
          </label>
        </form>
      </Dialog>
      <Toasts toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

// --- A file: one artifact

/** Names an artifact's file, where it isn't named so yet, for its owner. */
async function renameFile(actor: string, title: string) {
  const file = (await alto.files.list()).find((f) => f.actor === actor);
  const name = title.replace(/[/\\]/g, "-");
  if (!file) throw new Error("Not among their files.");
  if (file.name !== name) await alto.files.rename(file.address, name, { from: file.name });
}

function OneArtifact({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection } = useStatewire<State | undefined, Commands>({ transport });
  const canEdit = useCanWrite(worker);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const say = (e: unknown) => setToasts([{ id: Date.now(), text: errorText(e), problem: true }]);
  const [making, setMaking] = useState<Kind>();
  const sending = useRef(false);
  const artifact = state?.artifact ?? undefined;
  const page = useHtml(worker, artifact?.version, !!artifact);
  // The file is named as its artifact is titled: when it is made, and when an agent gives it another title. Alto takes that
  // as the app's word, which a name the person gave stands over: so a title changed since the file was named is given as theirs.
  const title = artifact?.title;
  const unfiled = state?.unfiled;
  useEffect(() => {
    if (!title) return;
    void alto
      .setTitle(title)
      .then(() => (unfiled ? renameFile(worker.id, title).then(() => commands.filed(title)) : undefined))
      // Not its owner, or another file there has the name.
      .catch(() => {});
  }, [worker, title, unfiled]);

  if (!state) return <Waiting connection={connection} worker={worker} what="artifact" />;
  // The file runs a build that keeps it another way than this page knows: a tab left open over an update.
  if (state.artifact === undefined)
    return (
      <div className="alone" role="alert">
        <p>Artifacts was updated. Reload to go on.</p>
        <button type="button" className="outline-btn" onClick={() => void alto.restart().catch(() => location.reload())}>
          Reload
        </button>
      </div>
    );

  /** One at a time: a second press while the file answers would send it twice. */
  const make = async (draft: Draft): Promise<boolean> => {
    if (sending.current) return false;
    sending.current = true;
    try {
      await commands.make(draft.title, draft.kind, draft.html);
      setMaking(undefined);
      return true;
    } catch (e) {
      say(e);
      return false;
    } finally {
      sending.current = false;
    }
  };

  return (
    <>
      <Panels
        headers={{
          main: (
            <>
              <span className="fills" role="heading" aria-level={1}>
                {artifact?.title ?? <AppName />}
              </span>
              {!canEdit && <small className="view-only">View only</small>}
            </>
          ),
          right: (
            <>
              <span className="fills">Code</span>
              {page.html !== undefined && <CopyButton text={page.html} label="Copy code" />}
            </>
          ),
        }}
        right={
          // Always there, so the panel keeps its place and its size while the artifact is made.
          artifact && page.html !== undefined ? (
            <Code bare title={`${artifact.title}: HTML`} code={page.html} language={page.html.length <= MAX_COLORED ? "html" : ""} />
          ) : (
            <div className="alone">
              <p>{artifact ? "" : "Its code shows here once it is made."}</p>
            </div>
          )
        }
      >
        {!artifact ? (
          <div className="alone">
            <p>{canEdit ? "Nothing here yet. Make it with Create, or bring your agent in from Alto's top bar and ask it for something: what it makes shows up here." : "Nothing here yet."}</p>
            {canEdit && <CreateMenu onKind={setMaking} onFile={(file) => void fromFile(file).then(make, say)} />}
          </div>
        ) : page.html === undefined && page.failed ? (
          <div className="alone" role="alert">
            <p>{page.failed}</p>
            <button type="button" className="outline-btn" onClick={page.retry}>
              Try again
            </button>
          </div>
        ) : (
          <SkeletonReveal loading={page.html === undefined} skeleton={<Skeleton width="100%" height="100%" radius={0} />}>
            <Running html={page.html} version={page.version ?? artifact.version} title={artifact.title} />
          </SkeletonReveal>
        )}
      </Panels>
      <NewArtifact kind={making} onClose={() => setMaking(undefined)} onMake={make} />
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

/** What Alto opened the app on: a file's LiveWorker, nothing (the start page), or why it can't be shown. */
type At = { worker?: LiveWorker; problem?: string };

async function find(): Promise<At> {
  try {
    const file = await alto.liveFile();
    // No file is the start page. A file on this device has no host to keep an artifact yet.
    if (!file) return {};
    if (!file.actor) return { problem: "This artifact is on this device only. Sign in to Alto to make it." };
    return { worker: await alto.liveWorkers.open(file.actor) };
  } catch (e) {
    return { problem: e instanceof CloudError && e.code === "no-shell" ? "Open Artifacts from Alto." : errorText(e) };
  }
}

function Page({ worker, problem }: At) {
  if (worker) return <OneArtifact worker={worker} />;
  if (!problem) return <Start />;
  return (
    <div className="alone" role="alert">
      <p>{problem}</p>
    </div>
  );
}

void find().then((at) => createRoot(document.getElementById("root")!).render(<Page {...at} />));
