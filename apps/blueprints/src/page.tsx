// What every screen of Blueprints' page draws with (main.tsx, reviews.tsx): the file's LiveWorker, links that route
// inside the page, times, the header, lists of rows, and the foot every screen shares: its review bar and the Board's
// composer. The look is alto-ui's, as nomOS's and the Board's.
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { Button, cn } from "alto-ui";
import { ChevronLeft } from "lucide-react";
import { createContext, use, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";

let worker: LiveWorker | undefined;
export const setWorker = (w: LiveWorker) => void (worker = w);
/** The file's LiveWorker, once start() opened it. */
export const liveWorker = () => worker!;
/** Only the owner decides (backend/src/index.ts): an editor or a viewer gets no decision or constraint controls. */
export const isOwner = () => worker!.roles.includes("owner");

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

export async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await worker!.fetch(path, init);
  const body = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok) throw new Error(body?.message ?? `Blueprints answered ${res.status}.`);
  // A read cut short is no answer, never an empty page. A write it answered is done, whatever else it said.
  if (body === null && !init.method) throw new Error("Blueprints' answer didn't arrive whole.");
  return body as T;
}
export const post = <T,>(path: string, body: unknown) => call<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

let navigate = () => {};
/** What go() runs once the address changed: the page reads its route again (main.tsx). */
export const onNavigate = (fn: () => void) => void (navigate = fn);
/** To one of the page's routes; `replace`: in place of this one (a step through what waits, which Back skips). */
export function go(path: string, replace = false) {
  if (location.pathname + location.search !== path) history[replace ? "replaceState" : "pushState"](null, "", path);
  window.scrollTo(0, 0);
  navigate();
}

/**
 * Draws what `update` sets, and keeps the first row on screen where it was: what came in above it pushes nothing you
 * read out of place (a live read, main.tsx). Rows say which they are with data-key.
 */
export function keepPlace(update: () => void) {
  const rows = () => [...document.querySelectorAll<HTMLElement>("main [data-key]")];
  const top = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
  const anchor = rows().find((e) => e.getBoundingClientRect().bottom > top);
  const key = anchor?.dataset.key;
  const was = anchor?.getBoundingClientRect().top;
  flushSync(update);
  const now = key === undefined ? undefined : rows().find((e) => e.dataset.key === key);
  if (now && was !== undefined) window.scrollBy(0, now.getBoundingClientRect().top - was);
}

/** A link to one of the page's routes: a plain click stays in the page; ⌘-click and the like are the browser's. */
export function Link({ to, ...props }: ComponentProps<"a"> & { to: string }) {
  return (
    <a
      href={to}
      {...props}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        go(to);
      }}
    />
  );
}

function when(at: number): string {
  const s = (Date.now() - at) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = new Date(at);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });
}
export const Time = ({ at }: { at: number }) => (
  <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}>
    {when(at)}
  </time>
);

let markSpace = 0;
/** The shell's chrome over the header's start (alto.markSpace()), which the header keeps clear of. */
export const setMarkSpace = (px: number) => void (markSpace = px);

/** A line under every screen's header while it holds: the connection's, when it is down (main.tsx). */
export const Status = createContext<ReactNode>(null);

/** The header: a way back, the title, and a tool (history) at the end; the Status line under it. */
export function Header({ title, back, extra }: { title: ReactNode; back?: string; extra?: ReactNode }) {
  return (
    <header className="sticky top-0 z-10 shrink-0 bg-background">
      <div className="grid min-h-bar grid-cols-[2.5rem_1fr_2.5rem] items-center border-b px-2 pt-[env(safe-area-inset-top)]" style={markSpace ? { paddingInlineStart: markSpace + 8 } : undefined}>
        {back ? (
          <Button asChild variant="ghost" size="icon" className="text-muted-foreground">
            <Link to={back} aria-label="Back">
              <ChevronLeft />
            </Link>
          </Button>
        ) : (
          <span />
        )}
        <h1 className="truncate text-center text-title">{title}</h1>
        {extra ?? <span />}
      </div>
      {use(Status)}
    </header>
  );
}

/**
 * The Board's app (did:web:assistant-ui.com:apps:board). Its composer sits at the foot of every screen (AUI-530; Simon,
 * Nov 28: "I can select something in the writing tab, and then comment on it in the composer directly, and you will know
 * exactly which line range and text I'm in"): Alto shows the Board's page /composer there (alto.embed), and it quotes
 * what is selected here (reportSelection). A shell that shows no other app's pages shows nothing in its place.
 */
const BOARD = "did:web:assistant-ui.com:apps:board";

/** Where a screen's review bar goes: the page's one foot (Page), which stays from screen to screen. */
const Foot = createContext<HTMLElement | null>(null);

/**
 * The page around every screen, and its foot: the screen's review bar over the Board's composer. The composer is shown
 * once and stays, so what is typed and quoted in it lives through moves between screens.
 */
export function Page({ children }: { children: ReactNode }) {
  const [foot, setFoot] = useState<HTMLElement | null>(null);
  return (
    <div className="flex min-h-dvh flex-col text-body">
      <Foot value={foot}>{children}</Foot>
      <footer className="sticky bottom-0 z-10 bg-background pb-[env(safe-area-inset-bottom)]">
        <div ref={setFoot} className="border-t empty:hidden" />
        <Composer />
      </footer>
    </div>
  );
}

/** The Board's composer: as tall as the Board says, its top line only while it shows (styles.css). */
function Composer() {
  const slot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    slot.current!.style.height = "0px";
    const shown = alto.embed(slot.current!, BOARD, "/composer");
    return () => shown.remove();
  }, []);
  return <div ref={slot} data-composer-slot className="border-t" />;
}

/** A screen: its header, its content, and what sits at the bottom in thumb's reach (the review bar, in the page's foot). */
export function Screen({ header, foot, children }: { header: ReactNode; foot?: ReactNode; children: ReactNode }) {
  const target = use(Foot);
  return (
    <>
      {header}
      <main className="mx-auto w-full max-w-2xl flex-1 px-gutter pt-5 pb-12">{children}</main>
      {foot && target && createPortal(foot, target)}
    </>
  );
}

/**
 * Tells Alto what is selected in a screen's text as it changes (alto.setSelection), for the composer at the foot: the
 * words, the screen's own address (`/b/writing?p=14`: the blueprint, the change in front) and the lines of its text they
 * are on, in words too. A blueprint read whole numbers its source's lines, a diff its new text's (markdown.tsx, alto-ui/diff's DiffRows:
 * data-line, data-last). Anything else selected, or nothing, is null.
 */
export function reportSelection() {
  const lineOf = (n: Node | null) => (n instanceof Element ? n : n?.parentElement)?.closest<HTMLElement>("main [data-line]");
  let said = "";
  document.addEventListener("selectionchange", () => {
    const s = getSelection();
    const text = s && !s.isCollapsed ? s.toString() : "";
    const a = text.trim() ? lineOf(s!.anchorNode) : null;
    const b = a ? lineOf(s!.focusNode) : null;
    const lines = a && b ? [a, b].flatMap((e) => [Number(e.dataset.line), Number(e.dataset.last ?? e.dataset.line)]) : [];
    const [first, last] = [Math.min(...lines), Math.max(...lines)];
    const selection = lines.length ? { label: first === last ? `Line ${first}` : `Lines ${first} to ${last}`, address: location.pathname + location.search, lines: [first, last] as [number, number], text } : null;
    const key = JSON.stringify(selection);
    if (key === said) return;
    said = key;
    alto.setSelection(selection);
  });
}

/** A list's section; a quiet one (what went back, what wasn't taken) is muted. */
export const Section = ({ title, quiet, children }: { title: string; quiet?: boolean; children: ReactNode }) => (
  <section className={cn("mb-8", quiet && "text-muted-foreground")}>
    <h2 className="mb-1 text-meta font-medium text-muted-foreground">{title}</h2>
    {children}
  </section>
);

/** A row in a list: its title, a line, small facts under them; a link when it has somewhere to go. */
export function Row({ to, title, line, meta, aside }: { to?: string; title?: ReactNode; line?: ReactNode; meta?: ReactNode; aside?: ReactNode }) {
  const inner = (
    <>
      <span className="flex min-w-0 flex-col gap-0.5">
        {title && <span className="font-medium">{title}</span>}
        {line && <span>{line}</span>}
        {meta && <span className="text-meta text-muted-foreground">{meta}</span>}
      </span>
      {aside}
    </>
  );
  const row = "flex items-start justify-between gap-3 border-b py-3";
  return to ? (
    <Link to={to} data-key={to} className={cn(row, "outline-none focus-visible:ring-2 focus-visible:ring-ring/50")}>
      {inner}
    </Link>
  ) : (
    <div className={row}>{inner}</div>
  );
}

/** A small count or tag beside a row's title. */
export const Tag = ({ children }: { children: ReactNode }) => <span className="ml-2 rounded-full bg-muted px-2 py-px align-[1px] text-caption font-medium text-muted-foreground">{children}</span>;

export const Quiet = ({ children, className }: { children: ReactNode; className?: string }) => <p className={cn("text-muted-foreground", className)}>{children}</p>;
export const Lede = ({ children }: { children: ReactNode }) => <p className="mb-2 text-meta text-muted-foreground">{children}</p>;
export const Colophon = ({ children, top }: { children: ReactNode; top?: boolean }) => <p className={cn("text-meta text-muted-foreground", top ? "mb-5" : "mt-8")}>{children}</p>;
