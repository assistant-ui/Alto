// The viewer: the host's session, live, in @assistant-ui/trajectory's transcript. The host converts the session to the
// transcript tree and colors its code (publisher), so this page only draws: it reads no trace and loads no highlighter.
// It shows the session's own trajectory from the last few sealed chunks on (CHUNKS_SHOWN, more as the page scrolls near
// its top), plus the live tail, so a session of tens of thousands of steps draws only what is on the page. A step the
// host didn't change is the same node from one update to the next (Statewire applies the host's statepatch and keeps
// untouched values), so the transcript draws again only the steps that changed.
import "./styles.css";
import { totalsLine, type StepNode, type TrajectoryNode } from "@assistant-ui/trajectory/tree";
import { TrajectoryTreeTranscript, type TrajectoryFallback } from "@assistant-ui/trajectory/react/tree";
import { cn } from "alto-ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import { StatewireHttp } from "statewire/http";
import type { ChunkRef, Commands, State } from "../src/wire.ts";

const CHUNKS_SHOWN = 2;
/** How near the top (px) the page loads earlier chunks. */
const LOAD_EARLIER_AT = 400;
/** Sealed chunks kept beyond those shown (a chunk of 64 steps is tens of KB). */
const CACHED = 8;
/** A trajectory "running" with nothing new for this long was stopped (the converters say "interrupted"). */
const INTERRUPTED_MS = 6 * 3600_000;

// Over HTTP (SSE and posted frames), relative to the page: served at its host's root or under a path (trajectory-tail
// serve's /<name>/), straight or through a server that passes it on (nomOS), which then needs no WebSocket.
const transport = StatewireHttp<State, Commands>({ url: new URL(".", location.href).href });

function App() {
  const client = useStatewire<State | undefined, Commands>({ transport });
  const state = client.state;
  const documents = client.documents;
  const connected = client.connection.status === "connected";
  const [shown, setShown] = useState(CHUNKS_SHOWN);

  const refs: ChunkRef[] = state?.chunks ?? [];
  const wanted = refs.slice(Math.max(0, refs.length - shown));
  const hidden = refs.length - wanted.length;

  // Sealed chunks' steps by digest, kept across reconnects: a reconnect (every deploy of the server passing this on)
  // asks again only for the chunks whose digest it doesn't hold, not for all it shows.
  const cache = useRef(new Map<string, StepNode[]>());
  // The chunk documents this connection includes: what is shown and not cached, asked for again after a reconnect.
  const included = useRef(new Set<string>());
  useEffect(() => {
    if (!connected) included.current = new Set();
  }, [connected]);
  const wantedKeys = wanted.map((r) => r.key.join("\0")).join("\n");
  const missingKeys = wanted.filter((r) => !cache.current.has(r.digest) || included.current.has(r.key.join("\0"))).map((r) => r.key.join("\0")).join("\n");
  useEffect(() => {
    if (!connected) return;
    const want = new Set(missingKeys ? missingKeys.split("\n") : []);
    const add = [...want].filter((k) => !included.current.has(k));
    const drop = [...included.current].filter((k) => !want.has(k));
    for (const k of add) included.current.add(k);
    for (const k of drop) included.current.delete(k);
    const keys = (list: string[]) => list.map((k) => k.split("\0") as [string, string]);
    if (add.length) void client.commands.include(keys(add)).catch(() => add.forEach((k) => included.current.delete(k)));
    if (drop.length) void client.commands.exclude(keys(drop));
  }, [connected, missingKeys, client.commands]);

  const [version, setVersion] = useState(0);
  useEffect(() => documents?.subscribe(() => setVersion((v) => v + 1)), [documents]);
  const chunks = wanted.map((r) => {
    const steps = (documents?.get("default", r.key) as { steps: StepNode[] } | undefined)?.steps;
    if (steps) cache.current.set(r.digest, steps);
    return steps ?? cache.current.get(r.digest);
  });
  const loaded = chunks.every(Boolean);
  // Kept: the chunks shown, and the newest others up to CACHED.
  if (cache.current.size > CACHED + wanted.length) {
    const keep = new Set(wanted.map((r) => r.digest));
    for (const digest of cache.current.keys()) if (cache.current.size > CACHED + wanted.length && !keep.has(digest)) cache.current.delete(digest);
  }

  const tree = useMemo<TrajectoryNode | undefined>(() => {
    if (!state?.tree) return undefined;
    return { ...state.tree, children: [...chunks.flatMap((c) => c ?? []), ...state.tree.children] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.tree, version, wantedKeys]);

  // What's on the page: the tree once all of it is here, else the last one shown, so a reconnect never blanks it.
  const last = useRef<TrajectoryNode | undefined>(undefined);
  // How many of the chunks shown the cache held when the connection went: what a reconnect didn't fetch again.
  const cachedAtLoss = useRef(0);
  if (!connected) cachedAtLoss.current = wanted.filter((r) => cache.current.has(r.digest)).length;
  if (tree && loaded) last.current = tree;
  const view = tree && loaded ? tree : last.current;
  const info = state?.info;
  // The agent that wrote the trace (claude-code, antigravity-cli, codex), for the fallback reports. The transcript keeps
  // onFallback current itself, so this closure is passed straight through.
  const harness = info?.agent ?? "unknown";
  const reportFallback = (fallback: TrajectoryFallback) => tell({ event: "fallback", harness, ...fallback });
  useTelemetry(client.connection.status, !!(tree && loaded), wanted.length, cachedAtLoss.current);

  // Follow the end while the page is at it; keep the place when earlier steps come in above.
  const frame = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  /** Where the page was when earlier steps were asked for: its first row on screen and that row's place. */
  const before = useRef<{ height: number; top: number; row?: Element; rowTop?: number } | undefined>(undefined);
  const scroller = () => frame.current?.querySelector<HTMLDivElement>('[data-slot="trajectory-transcript"]') ?? null;
  const showEarlier = () => {
    const el = scroller();
    if (el) {
      // The first call row on screen, else the first turn: a turn's own top can move as the model's header leaves it.
      const edge = el.getBoundingClientRect().top;
      const onScreen = (selector: string) => [...el.querySelectorAll(selector)].find((r) => r.getBoundingClientRect().top >= edge);
      const row = onScreen('[data-slot="trajectory-transcript-call"]') ?? onScreen("ol > li");
      before.current = { height: el.scrollHeight, top: el.scrollTop, ...(row && { row, rowTop: row.getBoundingClientRect().top }) };
    }
    // Not past those there are: one that comes later, above these, would push them down.
    setShown((n) => n + Math.min(CHUNKS_SHOWN, live.current.hidden));
  };
  // Near the top, the next earlier chunks load, one batch at a time (not while one is on its way), until the start.
  // Read when it's needed, not when the page last drew: the draw that lands a batch still has it on its way.
  const live = useRef({ hidden, loaded });
  live.current = { hidden, loaded };
  const loadEarlier = () => {
    if (live.current.hidden > 0 && live.current.loaded && !before.current) showEarlier();
  };
  const nearTop = (el: HTMLDivElement) => el.scrollTop < LOAD_EARLIER_AT && !atEnd.current;
  useEffect(() => {
    const el = scroller();
    if (!el) return;
    const onScroll = () => {
      atEnd.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 80;
      if (nearTop(el)) loadEarlier();
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [view !== undefined]);
  useLayoutEffect(() => {
    const el = scroller();
    if (!el) return;
    if (before.current) {
      // The same row where it was (the transcript keeps a turn's row when steps load above it), else by the height added.
      const { row, rowTop, height, top } = before.current;
      if (row?.isConnected && rowTop !== undefined) el.scrollTop += row.getBoundingClientRect().top - rowTop;
      else el.scrollTop = top + (el.scrollHeight - height);
      before.current = undefined;
      // Still near the top (a short batch): the next one.
      if (nearTop(el)) loadEarlier();
    } else if (atEnd.current) {
      el.scrollTop = el.scrollHeight;
      // Too short to scroll up through: the earlier chunks load until it isn't, or until the start.
      if (el.scrollHeight - el.clientHeight < LOAD_EARLIER_AT) loadEarlier();
    } else if (nearTop(el)) {
      // Reached the top while chunks were still on their way (a reconnect): no scroll comes to ask again.
      loadEarlier();
    }
  }, [view]);
  // The host converts a long session's end first: its earlier chunks can come when the page is at its top already.
  const more = hidden > 0;
  useEffect(() => {
    const el = scroller();
    if (more && el && nearTop(el)) loadEarlier();
  }, [more]);

  const lastAt = info?.end ? Date.parse(info.end) : NaN;
  const status = view?.status === "running" && Date.now() - lastAt > INTERRUPTED_MS ? "interrupted" : view?.status;

  return (
    <div className="flex h-full flex-col">
      <header className="border-border flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2 text-sm">
        <span className="min-w-0 max-w-full truncate font-medium">{info?.title ?? view?.id ?? "trajectory-tail"}</span>
        <span className={cn("text-muted-foreground", status === "running" && "text-emerald-600 dark:text-emerald-400")}>{status ?? "…"}</span>
        <span className="text-muted-foreground">{totalsLine(view?.totals).join(" · ")}</span>
        <span className="text-muted-foreground ms-auto">{connected && tree && loaded ? `live · ${((state?.ingest.bytes ?? 0) / 1e6).toFixed(1)} MB read` : view ? "reconnecting…" : client.connection.status}</span>
      </header>
      <div ref={frame} className="relative flex min-h-0 flex-1 flex-col">
        {/* Over the page, not above it: in the flow it would move what's on screen as it comes and goes. */}
        {connected && view && !loaded && shown > CHUNKS_SHOWN && (
          <p role="status" className="bg-background/90 text-muted-foreground pointer-events-none absolute inset-x-0 top-0 z-10 py-1.5 text-center text-xs">
            Loading earlier steps…
          </p>
        )}
        {view ? <TrajectoryTreeTranscript tree={view} className="flex-1" onFallback={reportFallback} /> : <p className="text-muted-foreground p-4 text-sm">{connected ? "Reading the session…" : "Connecting…"}</p>}
      </div>
    </div>
  );
}

/**
 * What the page tells the page framing it (`window.parent.postMessage`, `{ type: "trajectory-tail:telemetry", … }`), for
 * that page to count: `reconnect` once a reconnect has the whole document again (`ms` since it went, and how many of
 * the chunks shown came from the cache rather than the stream; the page shows the last document meanwhile, never a
 * blank), and `fallback` for each step the transcript drew with its generic view (its onFallback: an unknown tool, a tool
 * output shown as raw JSON, a raw markup row; each kind and name once a page load), with the trace's harness. Names
 * only: nothing of the trace goes along.
 */
function useTelemetry(status: string, complete: boolean, chunks: number, cached: number) {
  const lostAt = useRef<number | undefined>(undefined);
  const wasConnected = useRef(false);
  useEffect(() => {
    if (status === "connected") {
      // Back after a loss: a rebuilt host may serve what this code can't load, so look before the document comes again.
      if (lostAt.current !== undefined) reloadIfRebuilt();
      wasConnected.current = true;
    } else if (wasConnected.current && lostAt.current === undefined) lostAt.current = Date.now();
  }, [status]);
  useEffect(() => {
    if (!complete || lostAt.current === undefined || status !== "connected") return;
    tell({ event: "reconnect", ms: Date.now() - lostAt.current, chunks, cached });
    lostAt.current = undefined;
  }, [complete, status, chunks, cached]);
}

/**
 * As a connection comes back: the host may have restarted on a rebuilt viewer, and a page left open would keep running this
 * code, the fixes since never reaching it (nomOS PF-773, Dec 18). Loads the page again when its page no longer loads this script.
 */
function reloadIfRebuilt() {
  void fetch(new URL(".", location.href), { cache: "no-store" })
    .then((res) => (res.ok ? res.text() : ""))
    .then((html) => {
      const scripts = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => new URL(m[1]!, location.href).pathname);
      if (scripts.length && !scripts.includes(new URL(import.meta.url).pathname)) location.reload();
    })
    .catch(() => {});
}

function tell(data: Record<string, unknown>) {
  if (window.parent !== window) window.parent.postMessage({ type: "trajectory-tail:telemetry", ...data }, location.origin);
}

createRoot(window.document.getElementById("root")!).render(<App />);
