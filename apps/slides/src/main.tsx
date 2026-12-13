// Slides' page: the file's deck, live for everyone on the file. The deck and the commands are the file's Statewire
// host's (backend/src/host.ts), over cloudTransport; a slide an agent adds shows the moment it is added. Three views:
// the deck (every slide, small), Edit (the Markdown beside the slide the caret is in) and Present (one slide filling
// the frame). Drawn with appos-ui, as the Baseline is: quiet, no spinners, nothing moves.
import "./styles.css";
import { appos, CloudError, type LiveWorker } from "@assistant-ui/appos";
import { cloudTransport } from "appos-statewire/client";
import { Button, cn } from "appos-ui";
import { Markdown } from "appos-ui/markdown";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type MouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import { isTitle, slideAt, split, titleOf } from "../backend/src/deck";
import type { Commands, State } from "../backend/src/host";

const SAVE_MS = 400;

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

/** Where `b` differs from `a`, as one stretch: from `from` in both, to `to` in `a` and `toB` in `b`. */
function stretch(a: string, b: string) {
  const n = Math.min(a.length, b.length);
  let from = 0;
  while (from < n && a[from] === b[from]) from++;
  let end = 0;
  while (end < n - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { from, to: a.length - end, toB: b.length - end };
}

/**
 * The person's typing (`mine`, over `base`) laid over the file as it is now (`theirs`, which someone else changed since
 * `base`): both changes, when they touch different parts of the deck. Where they overlap, the person's typing wins, as
 * it is what they see.
 */
function rebase(base: string, mine: string, theirs: string): string {
  if (theirs === base) return mine;
  const m = stretch(base, mine);
  const t = stretch(base, theirs);
  if (m.to <= t.from) return mine.slice(0, m.toB) + base.slice(m.to, t.from) + theirs.slice(t.from);
  if (t.to <= m.from) return theirs.slice(0, t.toB) + base.slice(t.to, m.from) + mine.slice(m.from);
  return mine;
}

/** One slide at whatever width its box has: its type is sized to the box (styles.css, `cqw`), so it reads the same small and full. */
function Slide({ text, onOverflow }: { text: string; onOverflow?: (overflows: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (onOverflow && box.current && body.current) onOverflow(body.current.scrollHeight > box.current.clientHeight + 1);
  });
  return (
    <div ref={box} className={cn("slide", isTitle(text) && "slide-title")}>
      <div ref={body} className="slide-body">
        <Markdown text={text} />
      </div>
    </div>
  );
}

function Thumbnail({ text, number, onOpen }: { text: string; number: number; onOpen: () => void }) {
  const [long, setLong] = useState(false);
  const title = titleOf(text);
  return (
    <li>
      <button type="button" onClick={onOpen} className="group block w-full rounded-lg text-left outline-none" aria-label={`Present from slide ${number}${title ? `: ${title}` : ""}`}>
        <div className="pointer-events-none overflow-hidden rounded-lg border group-hover:border-foreground/30 group-focus-visible:ring-3 group-focus-visible:ring-ring/50">
          <Slide text={text} onOverflow={setLong} />
        </div>
        <p className="flex items-baseline gap-2 pt-1.5 text-meta">
          <span className="font-mono text-muted-foreground tabular-nums">{number}</span>
          <span className="min-w-0 flex-1 truncate">{title ?? (text ? "" : "Empty slide")}</span>
          {long && <span className="text-destructive">Too long</span>}
        </p>
      </button>
    </li>
  );
}

/** The slides, one after another, filling the frame. Arrows, Space, Page Up and Down, Home, End; a tap on the left third goes back. */
function Present({ slides, start, onExit }: { slides: string[]; start: number; onExit: (at: number) => void }) {
  const [at, setAt] = useState(start);
  const stage = useRef<HTMLDivElement>(null);
  const last = slides.length - 1;
  const now = Math.min(at, last);
  const go = (to: number) => setAt(Math.max(0, Math.min(to, last)));

  useEffect(() => stage.current?.focus(), []);
  // The screen stays on while presenting. The browser may say no (a low battery); presenting goes on without it. It
  // lets go of the lock while the page is hidden, so coming back takes it again.
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let gone = false;
    const request = () => {
      if (document.visibilityState !== "visible" || (lock && !lock.released)) return;
      void navigator.wakeLock
        ?.request("screen")
        .then((l) => (gone ? void l.release() : (lock = l)))
        .catch(() => {});
    };
    request();
    document.addEventListener("visibilitychange", request);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", request);
      void lock?.release();
    };
  }, []);

  function onKeyDown(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Enter and Space on the Exit button press it.
    if (e.target !== e.currentTarget && (e.key === "Enter" || e.key === " ")) return;
    const to: Record<string, number> = {
      ArrowRight: now + 1,
      ArrowDown: now + 1,
      PageDown: now + 1,
      " ": e.shiftKey ? now - 1 : now + 1,
      Enter: now + 1,
      n: now + 1,
      ArrowLeft: now - 1,
      ArrowUp: now - 1,
      PageUp: now - 1,
      Backspace: now - 1,
      p: now - 1,
      Home: 0,
      End: last,
    };
    if (e.key === "Escape") onExit(now);
    else if (e.key in to) go(to[e.key]!);
    else return;
    e.preventDefault();
  }

  function onClick(e: MouseEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    go(e.clientX - box.left < box.width / 3 ? now - 1 : now + 1);
  }

  const title = titleOf(slides[now] ?? "");
  return (
    <div ref={stage} tabIndex={-1} onKeyDown={onKeyDown} className="fixed inset-0 z-50 flex items-center justify-center bg-black outline-none" role="region" aria-label="Presenting">
      <div className="present-box" onClick={onClick}>
        <Slide text={slides[now] ?? ""} />
      </div>
      <p className="sr-only" aria-live="polite">
        Slide {now + 1} of {slides.length}
        {title ? `: ${title}` : ""}
      </p>
      <span aria-hidden className="pointer-events-none absolute right-4 bottom-3 font-mono text-meta text-white/50 tabular-nums">
        {now + 1} / {slides.length}
      </span>
      <Button variant="ghost" className="absolute top-2 right-2 h-11 text-white/50 hover:bg-white/10 hover:text-white focus-visible:text-white" onClick={() => onExit(now)}>
        Exit
      </Button>
    </div>
  );
}

function Deck({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands } = useStatewire<State | undefined, Commands>({ transport });
  const canEdit = worker.roles.includes("owner") || worker.roles.includes("editor");
  const [editing, setEditing] = useState(false);
  const [presenting, setPresenting] = useState<number>();
  const [problem, setProblem] = useState<string>();
  /** What the person typed and hasn't seen saved yet; undefined shows the file's text. */
  const [draft, setDraft] = useState<string>();
  const [caret, setCaret] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const editor = useRef<HTMLTextAreaElement>(null);
  const selection = useRef<[number, number]>([0, 0]);
  /** The deck the person's draft is typed over. */
  const base = useRef("");
  /** The deck the page's own last save made: newer than the state until the state catches up. */
  const saved = useRef<{ text: string; rev: number }>({ text: "", rev: 0 });
  /** A save in flight, and the draft to save once it lands: one at a time, so each is laid over the one before. */
  const busy = useRef(false);
  const queued = useRef<string>(undefined);
  /** The file's deck as the page knows it newest. A ref, so a save its timer runs sees the state as it is then. */
  const file = useRef("");
  file.current = state && state.rev >= saved.current.rev ? state.text : saved.current.text;

  const text = draft ?? file.current;
  const parts = useMemo(() => split(text), [text]);
  const slides = useMemo(() => parts.map((p) => p.text), [parts]);
  const current = slideAt(parts, caret);

  /**
   * Saves `value`, laid over what changed in the file since the person started typing (rebase), so an agent's change
   * elsewhere in the deck stays. Once it is saved and nothing newer was typed, the editor shows the file's text again.
   */
  function save(value: string) {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (busy.current) {
      queued.current = value;
      return;
    }
    const was = base.current;
    const next = rebase(was, value, file.current);
    base.current = value;
    busy.current = true;
    commands
      .write(next)
      .then(
        ({ rev }) => {
          saved.current = { text: next, rev };
          setProblem(undefined);
          if (!timer.current && queued.current === undefined) setDraft((d) => (d === value ? undefined : d));
        },
        (e: unknown) => {
          base.current = was;
          setProblem(errorText(e));
        },
      )
      .finally(() => {
        busy.current = false;
        const later = queued.current;
        queued.current = undefined;
        if (later !== undefined) save(later);
      });
  }

  function flush() {
    if (timer.current && draft !== undefined) save(draft);
  }

  function onInput(e: ChangeEvent<HTMLTextAreaElement>) {
    const value = e.target.value;
    if (draft === undefined) base.current = file.current;
    setDraft(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => save(value), SAVE_MS);
    track();
  }

  function track() {
    const t = editor.current;
    if (!t) return;
    selection.current = [t.selectionStart, t.selectionEnd];
    setCaret(t.selectionStart);
  }

  // Someone else's change replaces the editor's text: the caret stays on the text it was on, not at the end.
  const shown = useRef(text);
  useLayoutEffect(() => {
    const was = shown.current;
    shown.current = text;
    const t = editor.current;
    if (!t || document.activeElement !== t) return;
    const [start, end] = selection.current;
    if (t.selectionStart === start && t.selectionEnd === end) return;
    const d = stretch(was, text);
    const keep = (i: number) => (i >= d.to ? i + d.toB - d.to : Math.min(i, d.toB));
    t.setSelectionRange(keep(start), keep(end));
    selection.current = [t.selectionStart, t.selectionEnd];
  }, [text]);

  useEffect(() => {
    addEventListener("pagehide", flush);
    return () => removeEventListener("pagehide", flush);
  });

  // A deck emptied while it was shown (by someone else): nothing left to present.
  useEffect(() => {
    if (!slides.length) setPresenting(undefined);
  }, [slides.length]);

  if (!state) return null;

  if (presenting !== undefined && slides.length) {
    return (
      <Present
        slides={slides}
        start={presenting}
        onExit={(at) => {
          setPresenting(undefined);
          if (editing) {
            const offset = parts[at]?.from ?? 0;
            requestAnimationFrame(() => {
              editor.current?.focus();
              editor.current?.setSelectionRange(offset, offset);
              track();
            });
          }
        }}
      />
    );
  }

  const header = (
    <header className="sticky top-0 z-10 flex h-bar items-center gap-2 border-b bg-background px-gutter">
      <h1 className="text-title">Slides</h1>
      <span className="min-w-0 flex-1 truncate text-meta text-muted-foreground tabular-nums">
        {editing && slides.length ? `Slide ${current + 1} of ${slides.length}` : slides.length === 1 ? "1 slide" : `${slides.length} slides`}
      </span>
      {canEdit && (
        <Button
          variant="secondary"
          onClick={() => {
            if (editing) flush();
            setEditing(!editing);
          }}
        >
          {editing ? "Done" : "Edit"}
        </Button>
      )}
      <Button disabled={!slides.length} onClick={() => setPresenting(editing ? current : 0)}>
        Present
      </Button>
    </header>
  );

  if (editing) {
    return (
      <div className="flex h-dvh flex-col text-body">
        {header}
        {problem && <p className="px-gutter pt-2 text-meta text-destructive">{problem}</p>}
        <main className="grid min-h-0 flex-1 grid-rows-[auto_1fr] gap-3 p-gutter md:grid-cols-2 md:grid-rows-1">
          <section aria-label={`Slide ${current + 1}`} className="md:order-2">
            <div className="overflow-hidden rounded-lg border">
              <Slide text={slides[current] ?? ""} />
            </div>
          </section>
          <textarea
            ref={editor}
            autoFocus
            aria-label="Deck"
            spellCheck
            value={text}
            onChange={onInput}
            onSelect={track}
            placeholder={"# Title\n\nA subtitle\n\n---\n\n## The next slide\n\n- A point\n- Another"}
            className="min-h-48 resize-none rounded-lg border bg-transparent px-3 py-2.5 font-mono text-meta leading-5 outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:order-1"
          />
        </main>
      </div>
    );
  }

  return (
    <div className="text-body">
      {header}
      <main className="mx-auto max-w-6xl px-gutter">
        {problem && <p className="pt-3 text-meta text-destructive">{problem}</p>}
        {slides.length ? (
          <ol className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-x-4 gap-y-5 py-4">
            {slides.map((slide, i) => (
              <Thumbnail key={i} text={slide} number={i + 1} onOpen={() => setPresenting(i)} />
            ))}
          </ol>
        ) : (
          <div className="py-10 text-center">
            <p>No slides yet.</p>
            <p className="pt-1 text-muted-foreground">Write the deck in Markdown. A line of --- after a blank line starts the next slide.</p>
            {canEdit && (
              <Button variant="secondary" className="mt-4" onClick={() => setEditing(true)}>
                Write the first slide
              </Button>
            )}
          </div>
        )}
        <footer className="pt-4 pb-8 text-meta text-muted-foreground">
          <p>Agents reach this deck with the appOS CLI: appos attach &lt;this file's link, from Share&gt;.</p>
        </footer>
      </main>
    </div>
  );
}

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  if (worker) return <Deck worker={worker} />;
  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title">Slides</h1>
      </header>
      <main className="mx-auto max-w-3xl px-gutter">
        <p className="py-6 text-center text-muted-foreground">{problem}</p>
      </main>
    </div>
  );
}

/** The file appOS opened the app on, or one the person picks. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await appos.liveFile())?.actor ?? (await appos.files.open({ kind: "Slides" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Slides from appOS. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a deck from appOS's Home, or make one with New file." };
  try {
    return { worker: await appos.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
