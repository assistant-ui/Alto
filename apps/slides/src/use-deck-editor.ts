// Live deck editing state: rebase over remote edits, SentSaves tracking, caret preservation, and conflict/agent restore.
import { errorText } from "alto-ui/error-text";
import { heardWaiting, lay, typedWaiting, type Waiting } from "alto-ui/lay";
import { behind as sendBehind, onPageAway } from "alto-ui/on-page-away";
import { atCaret, BOX, ownUndo } from "alto-ui/own-undo";
import { kept, stretch } from "alto-ui/rebase";
import { SentSaves } from "alto-ui/saves";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type FocusEvent, type UIEvent } from "react";
import { flushSync } from "react-dom";
import { StatewireSendError } from "statewire";
import type { Commands, State } from "../backend/src/host";
import { lf, slideAt, split } from "../shared/deck";
import { conflicts, inMoved, lineRanges, rebase, restore, shiftRanges, slideGone, type Range } from "./merge";

const SAVE_MS = 400;

/** The LiveWorker refused a save over a revision that isn't the deck's any more (`conflict`). */
const isConflict = (e: unknown) => e instanceof StatewireSendError && "code" in e.failure && e.failure.code === "conflict";

type DeckCommands = {
  [K in "write" | "replaced" | "beforeAgents"]: (...args: Parameters<Commands[K]>) => Promise<Awaited<ReturnType<Commands[K]>>>;
};

type DeckConnection = {
  degraded: boolean;
  status: string;
  reconnect: () => void;
};

/** Keeps the Markdown deck editor synced with the LiveWorker, handling rebases, SentSaves, caret restoration, and conflict recovery. */
export function useDeckEditor({
  state,
  commands,
  connection,
  canEdit,
  editing,
}: {
  state: State | undefined;
  commands: DeckCommands;
  connection: DeckConnection;
  canEdit: boolean;
  editing: boolean;
}) {
  const [problem, setProblem] = useState<string>();
  /** Why the file refused the draft, in its words, until a save goes through: only this page has it. */
  const [refusal, setRefusal] = useState<string>();
  /** What the person typed and hasn't seen saved yet; undefined shows the file's text. */
  const [draft, setDraft] = useState<string>();
  const [caret, setCaret] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const editor = useRef<HTMLTextAreaElement>(null);
  const selection = useRef<[number, number]>([0, 0]);
  /** An edit while away moved the saved selection and left the browser's at the end. */
  const moved = useRef(false);
  const pointer = useRef(false);
  const restoring = useRef<number>(undefined);
  /** Where the text box was scrolled to, before what the browser does as it gets the focus. */
  const top = useRef(0);
  /** Someone else changed the selected text: until the person picks a place, the focus isn't put in the text box again. */
  const unpicked = useRef(false);
  /**
   * The file's deck the draft is typed over, and its revision: the newest the page knows. Each change the page hears is
   * merged into the draft as it comes and becomes the base, so a merge only ever lays a few keystrokes over one change.
   */
  const base = useRef({ text: "", rev: 0 });
  /** The draft as a ref, so a save its timer runs and a merge see it as it is then. */
  const mine = useRef<string>(undefined);
  /** The save in flight: its text, so its own echo isn't merged as someone else's change, over which revision, and its number. One at a time. */
  const sending = useRef<{ text: string; rev: number; n: number }>(undefined);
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
  /** Agents' newest change, where the person closed its notice (its revision). */
  const [heardOf, setHeardOf] = useState<number>();
  /**
   * This person's edits that were replaced, the oldest first, each until they dismiss it: the revision that had it, and
   * that version, read at once, as the file keeps only the last one replaced.
   */
  const [losses, setLosses] = useState<{ rev: number; over: number; read: () => ReturnType<DeckCommands["replaced"]> }[]>([]);
  /** The replacing save looked at last (its revision). */
  const replacedBy = useRef<number>(undefined);
  /** Their replaced version, shown to copy from. */
  const [yours, setYours] = useState<string>();

  const known = state && state.rev > base.current.rev ? lf(state.text) : base.current.text;
  const text = draft ?? known;
  /** Where the text box was scrolled to, and how long its text was, as a change that isn't this person's typing is drawn in it. */
  const scroll = useRef<{ top: number; height: number }>(undefined);
  /** Undo is the page's (alto-ui/own-undo): it takes back this person's words alone, and none that are stale. */
  const undo = useRef<ReturnType<typeof ownUndo<HTMLTextAreaElement>>>(undefined);
  const composing = useRef(false);
  /** What the text box waits with for that composition to end, once a change came. */
  const behind = useRef<Waiting>(undefined);
  const shown = useRef(text);
  const [, redraw] = useState(0);
  const shownBox = editor.current;
  let boxText = text;
  // One that went while it composed told of no end.
  if (!shownBox) {
    composing.current = false;
    behind.current = undefined;
  } else if (shownBox.value !== text) {
    if (composing.current || behind.current) boxText = behind.current?.box ?? shown.current;
    else scroll.current = { top: shownBox.scrollTop, height: shownBox.scrollHeight };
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
    const n = saves.send(value);
    sending.current = { text: value, rev, n };
    // Only the lines of the others' that this typing still replaces: the ones it left as they were stay theirs.
    const pending = replacing.current && { revs: [...replacing.current.revs], ranges: [...replacing.current.ranges] };
    const hunks = pending ? conflicts(over, value, pending.ranges) : [];
    let landed = false;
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

  /** The page goes: what was typed since the save on its way goes right behind it. */
  function leave() {
    const [value, on] = [mine.current, sending.current];
    const sent = sendBehind(on, value, (after) => {
      const n = saves.send(value!);
      sending.current = { text: value!, rev: on!.rev, n };
      // For a page that is brought back: the deck may not have taken it.
      again.current = true;
      return commands.write(value!, on!.rev, undefined, saves.page, n, after);
    });
    if (!sent) flush();
  }

  function onInput(e: ChangeEvent<HTMLTextAreaElement>) {
    typed(e.target.value);
  }

  function typed(value: string) {
    const b = behind.current;
    if (!b) edit(value);
    // The input event that ends a composition may say nothing new.
    else if (value !== b.box) edit((behind.current = typedWaiting(b, value)).text);
    clearTimeout(timer.current);
    timer.current = setTimeout(save, SAVE_MS);
    track();
  }

  /** The change that waited for a composition to end, in the text box. */
  const settle = useRef(() => {});
  settle.current = () => {
    const t = editor.current;
    if (composing.current || !behind.current || !t) return;
    typed(t.value);
    moveCaret.current = behind.current.move;
    behind.current = undefined;
    // Drawn at once: the next key would be read from the old text box, without the change.
    flushSync(() => redraw((n) => n + 1));
    // Not for a later change, where this one left the text as it was.
    moveCaret.current = undefined;
  };

  function cancelRestore() {
    if (restoring.current !== undefined) cancelAnimationFrame(restoring.current);
    restoring.current = undefined;
  }

  function track() {
    cancelRestore();
    const t = editor.current;
    if (!t) return;
    selection.current = [t.selectionStart, t.selectionEnd];
    setCaret(t.selectionStart);
  }

  // Keep the deck without the last step of the composition, even if a save put that step in it.
  useLayoutEffect(() => {
    const b = behind.current;
    if (!b && boxText === text) return;
    const was = b?.text ?? boxText;
    if (was !== text) {
      const next = heardWaiting(b, boxText, was, text);
      const move = moveCaret.current;
      if (move) next.move = b ? (i) => move(b.move(i)) : move;
      behind.current = next;
    }
    moveCaret.current = undefined;
  }, [text, boxText]);

  // Someone else's change replaces the editor's text: the caret stays on the text it was on, not at the end. A merge
  // into the draft says where its caret goes (rebase's move).
  useLayoutEffect(() => {
    const was = shown.current;
    shown.current = boxText;
    undo.current?.heard();
    const seen = scroll.current;
    scroll.current = undefined;
    if (editor.current && seen) editor.current.scrollTop = seen.top;
    const move = moveCaret.current;
    moveCaret.current = undefined;
    const t = editor.current;
    const [start, end] = selection.current;
    if (was === boxText && !move) return;
    const range: [number, number] | undefined =
      move && start === end ? [move(start), move(end)] : kept(was, boxText, start, end);
    const deleted = seen && start === end && document.activeElement === t && slideGone(was, boxText, start, move ? undefined : range);
    // The selected text changed under it, or the slide went: typing goes nowhere until the person picks again.
    const lostRange = !range || deleted;
    if (lostRange) {
      unpicked.current = true;
      setProblem(deleted ? "Someone else deleted the slide you were in. Click where you want to write." : "Someone else changed the text you had selected. Select it again.");
    }
    const [from, to] = range ?? [Math.min(start, boxText.length), Math.min(start, boxText.length)];
    const longer = t && seen ? t.scrollHeight - seen.height : 0;
    if (t && seen && longer) {
      /** How far below the top of what the person saw a place after the change was. */
      const y = (at: number) => {
        let down = 0;
        atCaret(t, at, (spot) => (down = spot.offsetTop - longer - seen.top));
        return down;
      };
      // Lines that came or went above the ones they see, or above the one they write in, don't move those.
      let above = y(stretch(was, boxText).toB) < 0;
      if (!above && boxText.slice(to) === was.slice(end)) {
        const caretY = y(to);
        above = caretY >= 0 && caretY < t.clientHeight;
      }
      if (above) t.scrollTop = seen.top + longer;
    }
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
  }, [boxText]);

  // The text box shows again: give the browser the selection before focus so it scrolls to the caret.
  useLayoutEffect(() => {
    const t = editor.current;
    if (!editing || !t) return;
    moved.current = false;
    t.setSelectionRange(...selection.current);
    if (!unpicked.current) t.focus();
    top.current = t.scrollTop;
    track();
  }, [editing]);

  function onFocus(e: FocusEvent<HTMLTextAreaElement>) {
    unpicked.current = false;
    const t = editor.current;
    if (!t) return;
    // The text box drawn after Done or Present has the steps of the one before it.
    undo.current = ownUndo(t, { ...BOX, again: () => editor.current });
    const changed = moved.current;
    moved.current = false;
    const clicked = pointer.current;
    pointer.current = false;
    // A click picks its own place. Returning from another window can send focus without a previous control.
    if (clicked || (!changed && !e.relatedTarget)) return;
    const range = selection.current;
    const before = top.current;
    if (changed) t.setSelectionRange(...range);
    // WebKit can put the caret at the start after focus. Leave any other new selection alone.
    restoring.current = requestAnimationFrame(() => {
      restoring.current = undefined;
      if (editor.current !== t || document.activeElement !== t) return;
      if (t.selectionEnd === 0) t.setSelectionRange(...range);
      track();
      if (t.selectionStart !== range[0] || t.selectionEnd !== range[1]) return;
      t.scrollTop = before;
      atCaret(t, t.selectionEnd, ({ offsetTop: y, offsetHeight: h }) => {
        if (y < t.scrollTop || y + h > t.scrollTop + t.clientHeight) t.scrollTop = y - t.clientHeight / 2;
      });
    });
  }

  useEffect(() => onPageAway(flush, leave));

  // This person's edit, replaced by someone else's typing over the same lines at the same time: say so, and offer it back.
  // The replacing save names the revisions whose lines it replaced; one kept from before names where its typing began,
  // and any revision after that, up to the one replaced, may be in it.
  const was = state?.replaced;
  const replacedRevs = was && (was.revs ?? [...wrote.current].filter((w) => w > (was.from ?? was.rev - 1) && w <= was.rev));
  const mineLost = was && !wrote.current.has(was.over) && replacedRevs!.some((w) => wrote.current.has(w)) ? was : undefined;
  useLayoutEffect(() => {
    if (!mineLost || replacedBy.current === mineLost.over) return;
    replacedBy.current = mineLost.over;
    const { rev, over } = mineLost;
    const first = commands.replaced();
    first.catch(() => {});
    // One that failed (the connection, say) is asked for again at the press.
    setLosses((all) => [...all, { rev, over, read: () => first.catch(() => commands.replaced()) }]);
  });
  const lost = losses[0];
  const dismissLost = () => {
    setLosses((all) => all.filter((one) => one !== lost));
    setYours(undefined);
  };
  const putBack = () =>
    lost?.read().then(
      (r) => {
        if (r.rev !== lost.rev) return;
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
        if (!pending.revs.includes(lost.over)) pending.revs.push(lost.over);
        pending.ranges.push(...back.ranges);
        if (merged) moveCaret.current = merged.move;
        flushSync(() => edit(merged?.text ?? back.text));
        save();
        dismissLost();
      },
      (e: unknown) => setProblem(errorText(e)),
    );
  const show = () =>
    lost?.read().then(
      (r) => r.rev === lost.rev && setYours(r.text),
      (e: unknown) => setProblem(errorText(e)),
    );

  // Agents' changes, still the newest: the deck from before them goes back as this page's write.
  const beforeAgents = state?.beforeAgents;
  const byAgent = state && canEdit && beforeAgents?.over === state.rev && heardOf !== beforeAgents.over ? beforeAgents : undefined;
  const restoreDeck = () =>
    commands.beforeAgents().then(
      (r) => {
        if (r.rev !== byAgent?.rev) return;
        // Typing not saved yet stays, over the restored deck; in the lines that are restored, below it.
        const [was, now] = [base.current.text, lf(r.text)];
        const merged = mine.current === undefined ? undefined : (inMoved(was, mine.current, now) ?? lay(was, mine.current, now));
        if (merged) moveCaret.current = merged.move;
        flushSync(() => edit(merged?.text ?? now));
        save();
      },
      (e: unknown) => setProblem(errorText(e)),
    );

  /** For when the text box shows again: the caret at this slide. */
  const pickSlide = (at: number) => {
    const offset = parts[at]?.from ?? 0;
    selection.current = [offset, offset];
    unpicked.current = false;
  };

  return {
    text,
    boxText,
    known,
    draft,
    slides,
    current,
    problem,
    refusal,
    editor,
    onInput,
    onFocus,
    // A selection made just before blur may have no select event while the box still has focus.
    onBlur: () => {
      if (restoring.current === undefined || editor.current?.selectionEnd) track();
      else cancelRestore();
    },
    onPointerDown: () => {
      cancelRestore();
      pointer.current = document.activeElement !== editor.current;
    },
    onPointerCancel: () => void (pointer.current = false),
    onScroll: (e: UIEvent<HTMLTextAreaElement>) => void (top.current = e.currentTarget.scrollTop),
    // Ignore the browser's selection while focus is elsewhere or it is still placing its caret.
    onSelect: () => restoring.current === undefined && document.activeElement === editor.current && track(),
    onCompositionStart: () => (composing.current = true),
    onCompositionEnd: () => {
      composing.current = false;
      // In a moment: the input event for the last of it may come only after this, and the next syllable may begin with the same key.
      setTimeout(() => settle.current());
    },
    flush,
    getText: () => mine.current ?? text,
    pickSlide,
    lost,
    yours,
    toggleYours: () => (yours === undefined ? void show() : setYours(undefined)),
    putBack,
    dismissLost,
    byAgent,
    restoreDeck,
    dismissAgent: () => byAgent && setHeardOf(byAgent.over),
  };
}
