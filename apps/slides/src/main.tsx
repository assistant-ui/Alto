// Slides' page: the file's deck, live for everyone on the file. The deck and the commands are the file's Statewire
// host's (backend/src/host.ts), over cloudTransport; a slide an agent adds shows the moment it is added. Three views:
// the deck (every slide, small), Edit (the Markdown beside the slide the caret is in) and Present (one slide filling
// the frame). Drawn with alto-ui, as the Baseline is: quiet, no spinners, nothing moves.
import "./styles.css";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AppName } from "alto-ui/app-name";
import { Button, cn } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { onPageAway } from "alto-ui/on-page-away";
import { lay } from "alto-ui/lay";
import { kept } from "alto-ui/rebase";
import { SentSaves } from "alto-ui/saves";
import { Offline, useCanWrite, Waiting } from "alto-ui/live";
import { Markdown } from "alto-ui/markdown";
import { Unsaved } from "alto-ui/unsaved";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { StatewireSendError, useStatewire } from "statewire";
import { isTitle, lf, slideAt, split, titleOf } from "../shared/deck";
import type { Commands, State } from "../backend/src/host";
import { conflicts, lineRanges, rebase, restore, shiftRanges, slideAfter, type Range } from "./merge";

const SAVE_MS = 400;


/** The LiveWorker refused a save over a revision that isn't the deck's any more (host.ts, `conflict`). */
const isConflict = (e: unknown) => e instanceof StatewireSendError && "code" in e.failure && e.failure.code === "conflict";

/** One slide at whatever width its box has: its type is sized to the box (styles.css, `cqw`), so it reads the same small and full. */
function Slide({ text, onOverflow }: { text: string; onOverflow?: (overflows: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const b = box.current;
    const content = body.current;
    if (!onOverflow || !b || !content) return;
    // A code block scrolls inside itself, so its long line never makes the slide wider.
    const cutsCode = () => [...content.querySelectorAll("pre")].some((pre) => pre.scrollWidth > pre.clientWidth);
    const measure = () =>
      onOverflow(b.scrollWidth > b.clientWidth || content.scrollHeight > b.clientHeight + 1 || cutsCode());
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(b);
    observer.observe(content);
    // An image that loads after the slide is drawn makes it longer with no render of its own.
    content.addEventListener("load", measure, true);
    return () => {
      observer.disconnect();
      content.removeEventListener("load", measure, true);
    };
  }, [text, onOverflow]);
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
  const [{ slides: before, at }, setPosition] = useState({ slides, at: start });
  const stage = useRef<HTMLDivElement>(null);
  const last = slides.length - 1;
  const now = Math.min(at, last);
  const go = (to: number) => setPosition({ slides, at: Math.max(0, Math.min(to, last)) });

  // Someone changed the deck: the slide shown stays, whatever its number is now.
  if (slides !== before) go(slideAfter(before, slides, at));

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
    // A link or a control on the slide does its own thing; a click on the slide itself moves on.
    if ((e.target as Element).closest("a, button, input, select, textarea, summary, label")) return;
    const box = e.currentTarget.getBoundingClientRect();
    go(e.clientX - box.left < box.width / 3 ? now - 1 : now + 1);
  }

  const title = titleOf(slides[now] ?? "");
  return (
    <div ref={stage} tabIndex={-1} onKeyDown={onKeyDown} className="fixed inset-0 z-50 flex items-center justify-center bg-black outline-none" role="region" aria-label="Presenting">
      <div className="present-box" onClick={onClick}>
        <Slide key={now} text={slides[now] ?? ""} />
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
  const { state, commands, connection } = useStatewire<State | undefined, Commands>({ transport });
  const canEdit = useCanWrite(worker);
  const [editing, setEditing] = useState(false);
  const [presenting, setPresenting] = useState<number>();
  const [problem, setProblem] = useState<string>();
  /** Why the file refused the draft, in its words, until a save goes through: only this page has it. */
  const [refusal, setRefusal] = useState<string>();
  /** What the person typed and hasn't seen saved yet; undefined shows the file's text. */
  const [draft, setDraft] = useState<string>();
  const [caret, setCaret] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const editor = useRef<HTMLTextAreaElement>(null);
  const selection = useRef<[number, number]>([0, 0]);
  /** Someone else's change moved the remembered selection while the text box didn't have the focus: put back on focus. */
  const moved = useRef(false);
  /**
   * The file's deck the draft is typed over, and its revision: the newest the page knows. Each change the page hears is
   * merged into the draft as it comes and becomes the base, so a merge only ever lays a few keystrokes over one change.
   */
  const base = useRef({ text: "", rev: 0 });
  /** The draft as a ref, so a save its timer runs and a merge see it as it is then. */
  const mine = useRef<string>(undefined);
  /** The save in flight: its text, so its own echo isn't merged as someone else's change. One at a time. */
  const sending = useRef<string>(undefined);
  /** A save waits: for the one in flight to land, or for the newer deck that made its revision stale. */
  const again = useRef(false);
  /** Where a merge into the draft moves the caret, for the effect that keeps it on its text. */
  const moveCaret = useRef<(offset: number) => number>(undefined);
  /** The newest deck the page heard, for a save that lands to merge it in. */
  const latest = useRef(state);
  /** The saves over the base that weren't answered: whether the file took one, the next deck heard says (State's `saves`). */
  const [saves] = useState(() => new SentSaves());
  /**
   * Others' lines the draft overrode (rebase's `lost`), or that Put yours back puts back over: the revisions that wrote
   * them, and where those lines are in the base. Its next save names just the lines it replaced there (conflicts), and
   * the deck keeps their version.
   */
  const replacing = useRef<{ revs: number[]; ranges: Range[] }>(undefined);
  /** The revisions this page saved: one a later save replaced is this person's edit, lost, to tell them of. */
  const wrote = useRef(new Set<number>());
  /** The replacing save whose notice the person closed (its revision). */
  const [heardOf, setHeardOf] = useState<number>();
  /** Their replaced version, shown to copy from. */
  const [yours, setYours] = useState<string>();

  const known = state && state.rev > base.current.rev ? lf(state.text) : base.current.text;
  const text = draft ?? known;
  // A text box holds its own undo steps, which a change that isn't this person's typing (someone else's, a merge) would
  // leave stale: Undo then Redo replayed them over the new text. Such a change gets a fresh text box (its key), the
  // focus, selection and scroll carried over below; not while an input method composes, which a new box would end.
  const box = useRef({ key: 0, focused: false, scroll: 0 });
  const composing = useRef(false);
  const shownBox = editor.current;
  if (shownBox && shownBox.value !== text && !composing.current) {
    box.current = { key: box.current.key + 1, focused: document.activeElement === shownBox, scroll: shownBox.scrollTop };
  }
  const parts = useMemo(() => split(text), [text]);
  const slides = useMemo(() => parts.map((p) => p.text), [parts]);
  const current = slideAt(parts, caret);

  function edit(value: string | undefined) {
    mine.current = value;
    setDraft(value);
  }

  /**
   * The newest deck the page heard, into the draft (rebase) and as the new base. The typing is laid over what the file
   * had under it: the save's own text once it landed, so a deck that already holds the typing doesn't get it twice.
   */
  function hear() {
    const s = latest.current;
    if (!s || s.rev <= base.current.rev) return;
    const now = lf(s.text);
    const was = saves.heard(base.current.text, now, s.saves ? (s.saves[saves.page] ?? 0) : undefined);
    const over = base.current.rev;
    shiftRanges(replacing.current?.ranges ?? [], base.current.text, now);
    base.current = { text: now, rev: s.rev };
    if (mine.current === undefined) return;
    const merged = rebase(was, mine.current, now);
    if (merged.lost) {
      const r = (replacing.current ??= { revs: [], ranges: [] });
      for (let v = over + 1; v <= s.rev; v++) if (!r.revs.includes(v)) r.revs.push(v);
      r.ranges.push(...lineRanges(was, now, merged.text));
    }
    if (merged.text === mine.current) return;
    moveCaret.current = merged.move;
    edit(merged.text);
  }

  // A change the page hears. While a save is in flight it waits for the save's answer, which says whether the change
  // holds the typing. A save its revision made stale goes again.
  useLayoutEffect(() => {
    latest.current = state;
    if (sending.current !== undefined) return;
    hear();
    if (again.current) save();
  }, [state]);

  /**
   * Saves the draft over the revision it is based on. The LiveWorker refuses a stale one (a change the page hasn't heard
   * yet); once it comes, it is merged in and the save goes again. Once saved with nothing newer typed, the editor shows
   * the file's text.
   */
  function save() {
    clearTimeout(timer.current);
    timer.current = undefined;
    const value = mine.current;
    if (value === undefined) return;
    if (sending.current !== undefined) {
      again.current = true;
      // Stopped, the page tries no more by itself, and the save on its way waits for it.
      if (connection.degraded && connection.status === "stopped") connection.reconnect();
      return;
    }
    again.current = false;
    const { rev, text: over } = base.current;
    sending.current = value;
    // Only the lines of the others' that this typing still replaces: the ones it left as they were stay theirs.
    const pending = replacing.current && { revs: [...replacing.current.revs], ranges: [...replacing.current.ranges] };
    const hunks = pending ? conflicts(over, value, pending.ranges) : [];
    let landed = false;
    const n = saves.send(value);
    commands
      .write(value, rev, hunks.length ? { revs: pending!.revs, hunks } : undefined, saves.page, n)
      .then(
        (saved) => {
          landed = true;
          const r = replacing.current;
          if (r && pending) {
            r.revs = r.revs.filter((v) => !pending.revs.includes(v));
            r.ranges = r.ranges.filter((x) => !pending.ranges.includes(x));
            if (!r.ranges.length) replacing.current = undefined;
          }
          wrote.current.add(saved.rev);
          saves.landed(n);
          if (saved.rev > base.current.rev) {
            shiftRanges(replacing.current?.ranges ?? [], base.current.text, value);
            base.current = { text: value, rev: saved.rev };
          }
          // Drawn at once, as in finally: the next key is read from the text box, which has to show the new base by then.
          flushSync(() => {
            setProblem(undefined);
            setRefusal(undefined);
            if (mine.current === value && !timer.current) edit(undefined);
          });
        },
        (e: unknown) => {
          if (isConflict(e)) again.current = true;
          // Refused, it never landed; any other end (its answer lost, or expired after a restart) may have.
          else if (e instanceof StatewireSendError && e.failure.fate === "rejected") setRefusal(errorText(e));
          else setProblem(errorText(e));
          if (e instanceof StatewireSendError && e.failure.fate === "rejected") saves.refused(n);
        },
      )
      .finally(() => {
        sending.current = undefined;
        flushSync(hear);
        if (again.current && (landed || base.current.rev > rev)) save();
      });
  }

  function flush() {
    if (timer.current) save();
  }

  function onInput(e: ChangeEvent<HTMLTextAreaElement>) {
    edit(e.target.value);
    clearTimeout(timer.current);
    timer.current = setTimeout(save, SAVE_MS);
    track();
  }

  function track() {
    const t = editor.current;
    if (!t) return;
    selection.current = [t.selectionStart, t.selectionEnd];
    setCaret(t.selectionStart);
  }

  // Someone else's change replaces the editor's text: the caret stays on the text it was on, not at the end. A merge
  // into the draft says where its caret goes (rebase's move).
  const shown = useRef(text);
  useLayoutEffect(() => {
    const was = shown.current;
    shown.current = text;
    const move = moveCaret.current;
    moveCaret.current = undefined;
    const t = editor.current;
    const [start, end] = selection.current;
    if (was === text && !move) return;
    // A fresh text box (box above): where the last one was.
    const fresh = box.current;
    if (t && fresh.key && t.dataset.box !== String(fresh.key)) {
      t.dataset.box = String(fresh.key);
      t.scrollTop = fresh.scroll;
      if (fresh.focused) t.focus({ preventScroll: true });
    }
    const range: [number, number] | undefined =
      move && start === end ? [move(start), move(end)] : kept(was, text, start, end);
    // The selected text changed under it: typing goes nowhere until the person picks again.
    const lostRange = !range;
    if (lostRange) setProblem("Someone else changed the text you had selected. Select it again.");
    const [from, to] = range ?? [Math.min(start, text.length), Math.min(start, text.length)];
    // Not in the text box (the deck shows, or the focus is elsewhere): the remembered selection moves with its text,
    // for Edit to put back.
    if (!t || document.activeElement !== t) {
      selection.current = [from, to];
      setCaret(from);
      moved.current = true;
      return;
    }
    if (!move && !lostRange && t.selectionStart === start && t.selectionEnd === end) return;
    t.setSelectionRange(from, to);
    if (lostRange) t.blur();
    // The slide shown follows the caret.
    track();
  }, [text]);

  // Back to Edit: the caret where it was, and the slide shown with it.
  useLayoutEffect(() => {
    const t = editor.current;
    if (!editing || !t) return;
    const [start, end] = selection.current;
    moved.current = false;
    t.setSelectionRange(start, end);
    track();
  }, [editing]);

  // Back in the text box without leaving Edit (Tab from Present or Done): the selection someone else's change moved.
  function onFocus() {
    const t = editor.current;
    if (!moved.current || !t) return;
    moved.current = false;
    t.setSelectionRange(...selection.current);
    track();
  }

  useEffect(() => onPageAway(flush));

  // A deck emptied while it was shown (by someone else): nothing left to present.
  useEffect(() => {
    if (!slides.length) setPresenting(undefined);
  }, [slides.length]);

  if (!state) {
    return (
      <Bare>
        <Waiting connection={connection} worker={worker} loading="Loading the deck…" failed="The deck didn't load." />
      </Bare>
    );
  }

  // This person's edit, replaced by someone else's typing over the same lines at the same time: say so, and offer it back.
  // The replacing save names the revisions whose lines it replaced; one kept from before names where its typing began,
  // and any revision after that, up to the one replaced, may be in it.
  const was = state.replaced;
  const replacedRevs = was && (was.revs ?? [...wrote.current].filter((w) => w > (was.from ?? was.rev - 1) && w <= was.rev));
  const lost = was && heardOf !== was.over && !wrote.current.has(was.over) && replacedRevs!.some((w) => wrote.current.has(w)) ? was : undefined;
  const close = () => {
    setHeardOf(lost?.over);
    setYours(undefined);
  };
  const putBack = () =>
    commands.replaced().then(
      (r) => {
        if (r.rev !== lost?.rev) return;
        // Just the lines the winning save replaced (where its `won` differs from yours), put back into the deck as it is
        // now: what changed since stays, and the person's own typing goes over it. That save replaces the winning lines
        // in turn, and says so.
        const deck = base.current.text;
        const back = r.won === undefined ? undefined : restore(lf(r.won), lf(r.text), deck);
        const merged = back && mine.current !== undefined ? rebase(deck, mine.current, back.text) : undefined;
        if (!back || merged?.lost) {
          setYours(r.text);
          setProblem("Those lines changed again, so yours can't be put back automatically. Copy what you need from your version below.");
          return;
        }
        const pending = (replacing.current ??= { revs: [], ranges: [] });
        if (!pending.revs.includes(lost!.over)) pending.revs.push(lost!.over);
        pending.ranges.push(...back.ranges);
        if (merged) moveCaret.current = merged.move;
        flushSync(() => edit(merged?.text ?? back.text));
        save();
        close();
      },
      (e: unknown) => setProblem(errorText(e)),
    );
  const show = () =>
    commands.replaced().then(
      (r) => r.rev === lost?.rev && setYours(r.text),
      (e: unknown) => setProblem(errorText(e)),
    );
  const notice = lost && (
    <div role="alert" className="mx-gutter mt-3 grid gap-2 rounded-lg border px-3 py-2.5 text-meta">
      <p>Someone else changed the same lines while you edited, and their edit replaced yours. Yours is here until you dismiss this.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => (yours === undefined ? void show() : setYours(undefined))}>
          {yours === undefined ? "Show yours" : "Hide yours"}
        </Button>
        {canEdit && (
          <Button size="sm" variant="secondary" onClick={() => void putBack()}>
            Put yours back
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={close}>
          Dismiss
        </Button>
      </div>
      {yours !== undefined && <textarea readOnly aria-label="Your version" value={yours} className="h-48 resize-y rounded-md border bg-transparent px-2 py-1.5 font-mono text-meta leading-5" />}
    </div>
  );
  // Agents' changes, still the newest: the deck from before them goes back as this page's write.
  const beforeAgents = state.beforeAgents;
  const byAgent = canEdit && beforeAgents?.over === state.rev && heardOf !== beforeAgents.over ? beforeAgents : undefined;
  const restoreDeck = () =>
    commands.beforeAgents().then(
      (r) => {
        if (r.rev !== byAgent?.rev) return;
        // Typing not saved yet stays, over the restored deck; in the lines that are restored, below it.
        const merged = mine.current === undefined ? undefined : lay(base.current.text, mine.current, lf(r.text));
        if (merged) moveCaret.current = merged.move;
        flushSync(() => edit(merged?.text ?? lf(r.text)));
        save();
      },
      (e: unknown) => setProblem(errorText(e)),
    );
  const agentNotice = byAgent && (
    <div role="status" className="mx-gutter mt-3 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2.5 text-meta">
      <p className="flex-1">An agent changed the deck.</p>
      <Button size="sm" variant="secondary" onClick={() => void restoreDeck()}>
        Restore previous version
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setHeardOf(byAgent.over)}>
        Dismiss
      </Button>
    </div>
  );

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
      <h1 className="text-title"><AppName /></h1>
      <span className="min-w-0 flex-1 truncate text-meta text-muted-foreground tabular-nums">
        {editing && slides.length ? `Slide ${current + 1} of ${slides.length}` : slides.length === 1 ? "1 slide" : `${slides.length} slides`}
      </span>
      {/* Done stays for someone whose role went to viewer while they edited, to get back to the deck. */}
      {(canEdit || editing) && (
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

  // Not once the file has the draft after all, as another window or a save whose answer was lost left it.
  const unsaved = refusal && draft !== undefined && draft !== known && (
    <div className="px-gutter pt-3">
      <Unsaved why={refusal} text={() => mine.current ?? text} name={`${titleOf(text) || "Deck"}.md`} next={canEdit} />
    </div>
  );

  if (editing) {
    return (
      <div className="flex h-dvh flex-col text-body">
        {header}
        {unsaved}
        <Offline connection={connection} unsaved={canEdit} className="px-gutter pt-2" />
        {problem && <p className="px-gutter pt-2 text-meta text-destructive">{problem}</p>}
        {notice}
        {agentNotice}
        <main className="grid min-h-0 flex-1 grid-rows-[auto_1fr] gap-3 p-gutter md:grid-cols-2 md:grid-rows-1">
          <section aria-label={`Slide ${current + 1}`} className="md:order-2">
            <div className="overflow-hidden rounded-lg border">
              <Slide key={current} text={slides[current] ?? ""} />
            </div>
          </section>
          <textarea
            key={box.current.key}
            ref={editor}
            autoFocus={!box.current.key}
            onCompositionStart={() => (composing.current = true)}
            onCompositionEnd={() => (composing.current = false)}
            aria-label="Deck"
            spellCheck
            value={text}
            onChange={onInput}
            onFocus={onFocus}
            // Only the person's own selection: setting the text while the focus is elsewhere moves the browser's.
            onSelect={() => document.activeElement === editor.current && track()}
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
      {unsaved}
      <div className="mx-auto max-w-6xl">
        {notice}
        {agentNotice}
      </div>
      <main className="mx-auto max-w-6xl px-gutter pb-8">
        <Offline connection={connection} unsaved={canEdit} className="pt-3" />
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
      </main>
    </div>
  );
}

/** The page with no deck to show: its bar, and what's said instead. */
function Bare({ children }: { children: ReactNode }) {
  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title"><AppName /></h1>
      </header>
      <main className="mx-auto max-w-3xl px-gutter">{children}</main>
    </div>
  );
}

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  if (worker) return <Deck worker={worker} />;
  return (
    <Bare>
      <p className="py-6 text-center text-muted-foreground">{problem}</p>
    </Bare>
  );
}

/** The file Alto opened the app on, or one the person picks. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Slides" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Slides from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a deck from Alto's Home, or make one with New file." };
  try {
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
