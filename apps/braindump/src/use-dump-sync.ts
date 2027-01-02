// Live text synchronization (`lay` merge + debounced save) for Brain Dump.
import { carriedOut, errorText } from "alto-ui/error-text";
import { forget } from "alto-ui/kept";
import { lay } from "alto-ui/lay";
import { behind, onPageAway } from "alto-ui/on-page-away";
import { ownKept } from "alto-ui/own-kept";
import { BOX, ownUndo } from "alto-ui/own-undo";
import { keepView, textareaFocus } from "alto-ui/textarea-focus";
import { useCallback, useEffect, useRef, useState, type CompositionEvent, type FocusEvent } from "react";
import type { State, Wrote } from "../backend/src/host";
import { MAX_CHARS, type Source } from "./local";

/** A text too long to be saved, and the file's it was changed from: this browser has it meanwhile, for its person alone, so a new page has it again. */
type Long = { text: string; from: string; rev?: number };
let known = () => {};
let left = () => {};
const own = ownKept({ known: () => known(), left: () => left() });

/** A save: its text, the file's it was changed from, its number, and the number of the one it went right behind. */
type Going = { text: string; over: { text: string; rev?: number }; n: number; after?: number };

/** The name of `file`'s too long text here. */
const longKeyOf = (file: string) => `long:${file}`;
/** Drops the too long text kept for `file`, whoever's: the person deleted the file. */
export const forgetLong = (file: string) => forget((key) => key.endsWith(` ${longKeyOf(file)}`));

/** How long after the last change the dump is saved. */
const SAVE_AFTER_MS = 500;

/** `text` with a `phrase` at its end, as a word of its own. */
const withPhrase = (text: string, phrase: string) => (text && phrase && !/\s$/.test(text) ? `${text} ${phrase}` : text + phrase);

/** Keeps the textarea in sync with the file (`lay` over remote edits) and saves changes after a short pause. */
export function useDumpSync({
  file,
  state,
  commands,
}: {
  /** Names the file in this browser. */
  file: string;
  state: State | undefined;
  commands: Source["commands"];
}) {
  /** What is in the box (`typed`), and the phrases said that wait to go in after it (`said`), as `waits` has them. */
  const [{ typed, said }, draw] = useState({ typed: "", said: "" });
  const waits = useRef("");
  /** The dump: what is in the box, then the phrases that wait. */
  const text = withPhrase(typed, said);
  const latest = useRef("");
  const put = useCallback((typed: string, said = "") => {
    waits.current = said;
    latest.current = withPhrase(typed, said);
    draw({ typed, said });
  }, []);
  /** The file's text this page last took or saved, which the box is changed from, and its revision. */
  const base = useRef<{ text: string; rev?: number }>({ text: "" });
  /** The save on its way. One at a time: until it is answered, whose text the file has can't be told. */
  const saving = useRef<Promise<void>>(undefined);
  /** What it sent; and as the page leaves, what went right behind it. */
  const going = useRef<Going>(undefined);
  const last = useRef<{ save: Going; answer: Promise<Wrote> }>(undefined);
  /** This page's id for the file, and how many saves it has sent: a save sent again goes in once (Commands.write). */
  const [page] = useState(() => crypto.randomUUID());
  const count = useRef(0);
  /** A save whose answer never came: sent again as it was before anything else, so it is known whether the file has it. */
  const unsure = useRef<Going>(undefined);
  const newest = useRef(state);
  newest.current = state;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const box = useRef<HTMLTextAreaElement>(null);
  /** Undo in the box is the page's (alto-ui/own-undo): it takes back this person's words alone. */
  const undo = useRef<ReturnType<typeof ownUndo<HTMLTextAreaElement>>>(undefined);
  const [place] = useState(() => textareaFocus(() => box.current));
  function onFocus(e: FocusEvent<HTMLTextAreaElement>) {
    undo.current = ownUndo(box.current!, BOX);
    place.handlers.onFocus(e);
  }
  /** How many times a change from the file (another person's, or this one's other window's) changed the box. */
  const heard = useRef(0);
  /**
   * Whether words are being composed in the box (Korean, Japanese, Chinese, an accent), and the file's text that came
   * meanwhile: the box isn't touched until they are (`rest`). Nor while the mouse is down, when it is the press that
   * ended them (`ended`): the box would grow, and the button pressed move away before the click.
   */
  const composing = useRef(false);
  const ended = useRef(false);
  const pressed = useRef(false);
  const held = useRef<{ text: string; rev?: number }>(undefined);
  /** Why the last save failed: a line of its own, so a save never takes away what Format, Clear or the microphone said. */
  const [problem, setProblem] = useState<string>();

  /**
   * Puts `next` in the box: all that isn't typed there goes in through this. `move` takes an offset in the box to the new
   * text, for the selection. At once, not when React draws: a key pressed before that would send the box as it was, and
   * take out what just came, or bring back what just went.
   * `whose` tells Undo whose change it is, somebody else's or the file's (`heard`), this person's (`typed`), or one that can't be taken back (`forget`).
   */
  const fill = useCallback((whose: "heard" | "typed" | "forget", next: string, move = (offset: number) => Math.min(offset, next.length)) => {
    const el = box.current;
    if (el && el.value !== next) {
      place.restore();
      const focused = document.activeElement === el;
      const { value, scrollTop } = el;
      const [start, end] = focused ? [el.selectionStart, el.selectionEnd] : place.range;
      const [from, to] = [move(start), move(end)];
      el.value = next;
      if (whose === "heard") keepView(el, value, scrollTop, end, to);
      const top = el.scrollTop;
      undo.current?.[whose]();
      // Words picked that changed are picked no more: typing would take out what isn't seen yet.
      const at = next.slice(from, to) === value.slice(start, end) ? from : to;
      if (focused) {
        el.setSelectionRange(at, to);
        place.track(whose === "heard" ? top : undefined);
      } else if (undo.current) {
        place.range = [at, to];
        place.moved = true;
      }
    } else if (whose === "forget") undo.current?.forget(); // They may have emptied the box before Clear.
    put(next);
  }, [put, place]);

  /** The file's text, first or as somebody else changed it: what was changed here and isn't saved is laid over it (lay). */
  const hear = useCallback((theirs: string, rev: number | undefined) => {
    if (composing.current) return void (held.current = { text: theirs, rev });
    if (theirs === base.current.text && rev === base.current.rev) return;
    // One from before the last save's answer.
    if (rev !== undefined && base.current.rev !== undefined && rev < base.current.rev) return;
    const both = lay(base.current.text, latest.current, theirs);
    base.current = { text: theirs, rev };
    if (both.text !== latest.current) {
      heard.current++;
      fill("heard", both.text, both.move);
    }
    if (both.text !== theirs) soon.current();
    else setProblem(undefined); // The file has all there is here.
  }, [fill]);
  const hearNewest = useCallback(() => {
    const now = newest.current;
    if (!now || saving.current) return;
    if (unsure.current) return soon.current();
    hear(now.text, now.rev);
  }, [hear]);
  useEffect(hearNewest, [state, hearNewest]);

  // A text too long to be saved, as a page before this one left it: over the file's as it is now, once nothing else is typed.
  const longKey = longKeyOf(file);
  const keeps = useRef(false);
  useEffect(() => {
    known = () => {
      const was = own.kept<Long>(longKey);
      if (!was || latest.current !== base.current.text) return;
      keeps.current = true;
      base.current = { text: was.from, rev: was.rev };
      fill("heard", was.text);
      hearNewest();
    };
    // Signed out: it goes with its person.
    left = () => {
      if (!keeps.current) return;
      keeps.current = false;
      fill("forget", base.current.text);
    };
    if (state) known();
    return () => void (known = left = () => {});
  }, [!state, longKey, fill, hearNewest]);
  useEffect(() => {
    const long = text.length > MAX_CHARS;
    if (long || keeps.current) own.keep(longKey, long ? ({ text, from: base.current.text, rev: base.current.rev } satisfies Long) : undefined);
    keeps.current = long;
  }, [text, state?.rev, longKey]);

  /** Saves a moment from now; one that waits already isn't put off by what others write, only by more typing (change). */
  const soon = useRef(() => {});
  soon.current = () => {
    timer.current ??= setTimeout(() => void saveNow.current(), SAVE_AFTER_MS);
  };
  const save = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (saving.current) return saving.current.then(() => saveNow.current());
    // Nothing left to save, so a failed save is over with.
    if (!unsure.current && latest.current === base.current.text) return setProblem(undefined);
    // Too long, it stays in the box, which says so, and is saved once it isn't.
    if (!unsure.current && latest.current.length > MAX_CHARS) return;
    const save: Going = (going.current = unsure.current ?? { text: latest.current, over: base.current, n: ++count.current });
    const had = newest.current?.rev;
    let again = false;
    const answered = (save: Going, answer: Promise<Partial<Wrote>>) =>
      answer.then(
        ({ rev, text: theirs }) => {
          unsure.current = undefined;
          setProblem(undefined);
          if (theirs !== undefined) return hear(theirs, rev);
          base.current = { text: save.text, rev };
          again = latest.current !== save.text;
        },
        (e: unknown) => {
          // Not in the file for sure: the box keeps it, and the next change, or the file's next text, saves it again.
          unsure.current = carriedOut(e) ? save : undefined;
          setProblem(errorText(e));
        },
      );
    saving.current = answered(save, commands.write(save.text, save.over.rev, page, save.n, save.after) as Promise<Wrote>);
    await saving.current;
    // What went right behind it as the page left, which is back.
    while (last.current) {
      const { save, answer } = last.current;
      last.current = undefined;
      saving.current = answered(save, answer);
      await saving.current;
    }
    saving.current = undefined;
    // Asked again with the next change, or now when something came from the file meanwhile.
    if (unsure.current) return newest.current?.rev === had ? undefined : soon.current();
    if (again) soon.current();
    // What came while it was on its way; a file from before revisions is heard with its next change.
    if (newest.current?.rev !== undefined) hearNewest();
  }, [commands, page, hear, hearNewest]);
  const saveNow = useRef(save);
  saveNow.current = save;

  // What was typed in the last moment goes with the page, or as it is hidden: a phone ends such a page without a word.
  useEffect(() => {
    const leave = () => {
      const [text, on] = [latest.current, saving.current && going.current];
      if (on) {
        if (text.length > MAX_CHARS) return;
        const save: Going = { text, over: on.over, n: ++count.current, after: on.n };
        const answer = behind(on, text, (after) => commands.write(text, on.over.rev, page, save.n, after) as Promise<Wrote>);
        if (answer) last.current = { save: (going.current = save), answer };
      }
      // No time to ask about one without an answer first: over the text it was written on, as it is.
      else if (unsure.current) commands.write(text, base.current.rev, page, ++count.current).catch(() => {});
      else void saveNow.current();
    };
    return onPageAway(() => void saveNow.current(), leave);
  }, [commands, page]);

  /** The box was changed here: saved a moment after the last change. */
  const changed = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    soon.current();
  }, []);

  /** What is typed: the box has it already. */
  const change = useCallback((next: string) => {
    place.track();
    put(next, waits.current);
    changed();
  }, [put, changed, place]);

  /** A finished phrase from the microphone, added to the end of the dump: at once in what is saved, in the box once nothing is composed there. */
  const appendPhrase = useCallback(
    (phrase: string) => {
      const said = phrase.trim();
      if (!said) return;
      if (composing.current) put(box.current!.value, withPhrase(waits.current, said));
      else {
        const before = latest.current;
        const next = withPhrase(before, said);
        // Who writes at the end goes on after it.
        fill("typed", next, (offset) => (offset < before.length ? offset : next.length));
      }
      changed();
    },
    [put, fill, changed],
  );

  /** Nothing is composed or pressed any more: what waited goes in the box. */
  const rest = useCallback(() => {
    composing.current = ended.current = false;
    // The caret stays before the phrases: a Korean word is composed a syllable at a time, and its next one belongs to it.
    if (waits.current) fill("typed", latest.current);
    const now = held.current;
    held.current = undefined;
    if (now && !saving.current && !unsure.current) hear(now.text, now.rev);
    hearNewest();
  }, [fill, hear, hearNewest]);
  useEffect(() => {
    let soon: ReturnType<typeof setTimeout>;
    const down = () => {
      clearTimeout(soon);
      pressed.current = true;
    };
    // After the click, which comes right behind.
    const up = () => {
      clearTimeout(soon);
      soon = setTimeout(() => {
        pressed.current = false;
        if (ended.current) rest();
      });
    };
    // A drag and a context menu may keep the mouseup to themselves.
    const ups = ["mouseup", "dragend", "contextmenu"];
    addEventListener("mousedown", down, true);
    for (const name of ups) addEventListener(name, up, true);
    return () => {
      clearTimeout(soon);
      removeEventListener("mousedown", down, true);
      for (const name of ups) removeEventListener(name, up, true);
    };
  }, [rest]);

  const onCompositionStart = useCallback(() => {
    composing.current = true;
    ended.current = false;
  }, []);

  const onCompositionEnd = useCallback((e: CompositionEvent<HTMLTextAreaElement>) => {
    // At once, not in a timer: the next word may begin with the same key. The box has the finished word already.
    if (withPhrase(e.currentTarget.value, waits.current) !== latest.current) change(e.currentTarget.value);
    ended.current = true;
    if (!pressed.current) rest();
  }, [change, rest]);

  return { box, problem, text, typed, said, latest, heard, fill, change, changed, appendPhrase, save, editorFocus: { ...place.handlers, onFocus }, onCompositionStart, onCompositionEnd };
}
