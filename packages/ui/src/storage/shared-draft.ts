// A field of words that more than one person may write in at once (a sticky, a note): what others write shows in it
// while its person types, laid together with theirs (lay), and what they typed is saved with the words it was changed
// from, so the file can lay it together too.
import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type CompositionEvent, type FocusEvent } from "react";
import { flushSync } from "react-dom";
import { BOX, ownUndo } from "../input/own-undo";
import { textareaFocus } from "../input/textarea-focus";
import { Base, carried, carriedSelection, lay, layInto, layLine, layOn, type Kept, type Save } from "../text/lay";
import { oneLine } from "../text/one-line";
import { holds, kept, stretch } from "../text/rebase";
import { onPageAway, onSigningOut } from "./on-page-away";

type Field = HTMLInputElement | HTMLTextAreaElement;

export type { Kept };

/** Each field on the page: whether it has words its file doesn't. */
const fields = new Set<() => boolean>();
/** Whether any field of useSharedDraft has words that its file doesn't, typed a moment ago or refused: they are only on the page (onRestart). */
export const hasUnsavedWords = (): boolean => [...fields].some((unsaved) => unsaved());

/** A field's words that its file doesn't have, and the file's they were changed from. */
export type Unsaved = { text: string; from: string };
/** Where a field's words are kept until the file has them (alto-ui/own-kept): `keep` with none drops them. Another one is read anew. When `left` aborts, useSharedDraft clears the field and its undo steps. */
export type KeepsUnsaved = { left: AbortSignal; read(): Unsaved | undefined; keep(words: Unsaved | undefined): void };

const fresh = (file: string) => ({ file, text: file, base: new Base(file), failed: [] as Save[], waits: false, sending: 0, answered: 0, last: undefined as Save | undefined, newest: undefined as Save | undefined, held: false, typed: false, composing: false, pause: undefined as ReturnType<typeof setTimeout> | undefined });

/** How long a pause in typing is, before what was typed is saved. */
const PAUSE_MS = 600;

/**
 * Spread what it answers on an input or a textarea. `value`: the file's words, with this page's own changes the file
 * hasn't answered yet already in them. `save` gets the field's words and the file's they were changed from, and answers
 * whether they are kept; ones that aren't stay in the field. It is also called as the field goes from the page while
 * somebody writes in it, since what they write in may just have been removed. `required`: a blank field isn't saved.
 * `code`: a code file's text. It is saved as it was typed, with the spaces and lines around it, and one save at a time:
 * what is typed while one is on its way goes with the next, over what the file answered. Two at once would each be laid
 * over somebody else's words on their own, and one word typed in between could end up in two places.
 * `line`: it is one line, a title: a line break pasted in it is a space, and the file lays it with layLine too.
 * `unsaved`: keeps the words that were sent, for a page that starts again: until the file has them, they are in the field there.
 * `over`: is given a function that answers what the field's words are changed from, whenever it is asked.
 */
export function useSharedDraft(value: string, save: (text: string, from: string) => Promise<Kept>, { required = false, code = false, line = false, over, unsaved }: { required?: boolean; code?: boolean; line?: boolean; over?: { current?: () => string }; unsaved?: KeepsUnsaved } = {}) {
  /** What the field shows while somebody is in it, or while it has words the file hasn't; the file's own else. */
  const [draft, setDraft] = useState<string>();
  const [, drawAgain] = useState(0);
  // Read and set by events, which may come between two draws: the field's words and the file's they were changed from never part.
  const [at] = useState(() => ({ ...fresh(value), field: null as Field | null, undo: undefined as ReturnType<typeof ownUndo<Field>> | undefined }));
  const [place] = useState(() => textareaFocus(() => at.field));
  at.file = value;
  if (over) over.current = () => at.base.from;
  const left = unsaved?.left;
  useLayoutEffect(() => {
    const drop = () => {
      clearTimeout(at.pause);
      Object.assign(at, fresh(at.file));
      // Code fields keep their own value while focused.
      if (at.undo) {
        at.undo.el.value = at.file;
        at.undo.forget();
      }
      place.track();
      setDraft(undefined);
    };
    // A code field also draws its text in color and offers it to Run.
    const clear = () => at.held ? flushSync(drop) : drop();
    if (!left) return onSigningOut(clear);
    if (left.aborted) return drop();
    left.addEventListener("abort", clear);
    return () => left.removeEventListener("abort", clear);
  }, [left]);
  const put = (text: string) => setDraft((at.text = text));
  const hold = () => {
    if (at.held) return;
    at.held = true;
    // The same Base: a save sent before the caret left can still fail.
    at.base.heard(at.file);
    put(at.file);
  };
  /** What came from the file since, laid under what is in the field. Not into words being composed (Japanese, an accent). */
  const hear = () => {
    if (!at.held || at.composing || at.base.begins || at.file === at.base.from) return;
    const { from, later } = at.base.heard(at.file);
    const over = at.last?.text === from ? at.last.from : undefined;
    at.last = undefined;
    place.restore();
    const view = place.view();
    const text = at.field ? layInto(at.field, from, at.field.value, at.file, later, over, line) : (line ? layLine(from, at.text, at.file) : over === undefined ? lay(from, at.text, at.file, false, later) : layOn(over, from, at.text, at.file)).text;
    place.track(view);
    at.undo?.heard();
    put(text);
  };
  const same = (text: string) => (code ? text : text.trim());
  useEffect(() => {
    const unsaved = () => at.held && same(at.text) !== same(at.file);
    fields.add(unsaved);
    return () => void fields.delete(unsaved);
  }, []);
  /** `going`: the field goes from the page. `now`: the page goes, so nothing waits. */
  const commit = async (going = false, now = going): Promise<boolean> => {
    if (left?.aborted) return false;
    clearTimeout(at.pause);
    // Until the next draw nobody knows what the last save's words are changed from now (settle).
    if ((at.failed.length || at.base.begins || (code && at.sending)) && !now) return (at.waits = true), false;
    const [text, base] = [same(at.text), at.base];
    if (!at.held) return true;
    if ((required && !text.trim()) || (text === same(base.from) && !going)) {
      // Taken out again, they aren't kept. Ones on their way still are.
      if (!at.sending) unsaved?.keep(undefined);
      return true;
    }
    unsaved?.keep({ text, from: base.from });
    const sent = (at.newest = base.sent(text));
    const { begins } = base;
    if (code) at.last = sent;
    at.sending++;
    const kept = await save(text, sent.from);
    if (left?.aborted || base !== at.base) return false;
    at.answered++;
    if (kept && at.newest === sent) unsaved?.keep(undefined);
    if (kept) base.kept(sent, kept);
    else at.failed.push(sent);
    if (!kept || begins || code) drawAgain((n) => n + 1);
    return !!kept;
  };
  /** Saves that failed, once the page is drawn without them: until then `value` still has their words, as if the file did. */
  const settle = () => {
    if (left?.aborted) return;
    const refused = at.failed.length > 0;
    for (const sent of at.failed.splice(0)) {
      if (!at.base.failed(sent, at.file)) continue;
      // The file's words were heard without them, and so the field's are too by now.
      const again = (line ? layLine : lay)(sent.from, sent.text, at.text).text;
      if (at.field) {
        // Another value puts the caret at its end. It goes where it was, after the words if it is where they go.
        place.restore();
        const { selectionStart: start, selectionEnd: end, selectionDirection, value } = at.field, { from, to, toB } = stretch(value, again);
        // Between two places they go, it stays with the words around it.
        const caret = end! >= to ? end! - to + toB : end! <= from ? end! : carried(value, again, end!);
        // A selection never takes the words in: the next key would replace them. Where they go inside it, the caret goes to its end.
        const range = (start! < end! && kept(value, again, start!, end!)) || [caret, caret];
        at.field.value = again;
        if (!at.composing) at.field.setSelectionRange(range[0]!, range[1]!, selectionDirection ?? undefined);
        place.track();
        at.undo?.heard();
      }
      put(again);
    }
    // A save is over once what the file answered is drawn, which is now.
    at.sending -= at.answered;
    at.answered = 0;
    if (at.base.begins) return;
    // They were kept as changed from words that the file may not have taken either.
    if (refused && !at.sending && same(at.text) !== same(at.base.from)) unsaved?.keep({ text: same(at.text), from: at.base.from });
    // What came from the file, before the next save goes: heard after it, the file's words would be without that save's.
    hear();
    if (!at.waits || (code && at.sending)) return;
    at.waits = false;
    if (at.field) void commit();
    else leave();
  };
  /** Saves what is in a field nobody is in, which then shows the file's words again. */
  const leave = () => {
    const { text, base } = at;
    void commit().then((kept) => {
      if (!kept || base !== at.base || at.field || at.text !== text) return;
      at.held = false;
      setDraft(undefined);
    });
  };
  const latest = useRef({ hear, commit, settle, leave });
  latest.current = { hear, commit, settle, leave };
  const shown = draft ?? value;
  const previous = useRef(shown);
  useLayoutEffect(() => {
    if (at.field && !at.held && at.field.value !== shown) at.field.value = shown;
    // After blur, Tab restores the saved selection in the words the field now shows.
    if (!at.field && at.undo && previous.current !== shown) {
      place.range = carriedSelection(previous.current, shown, ...place.range);
      place.moved = true;
    }
    previous.current = shown;
    at.undo?.heard();
  });
  useEffect(() => latest.current.settle());
  // What a page before this one couldn't save is in the field again, over what the file says by now, and is tried once more.
  useEffect(() => {
    if (left?.aborted) return;
    const words = unsaved?.read();
    if (!words || at.sending || (at.held && same(at.text) !== same(at.file))) return;
    if (holds(words.from, words.text, at.file)) return unsaved!.keep(undefined);
    at.held = true;
    at.base = new Base(at.file);
    const text = (line ? layLine : lay)(words.from, words.text, at.file).text;
    if (at.field) at.field.value = text;
    put(text);
    void commit();
  }, [unsaved]);
  useEffect(() => {
    // Neither a pause nor the caret leaving comes when the tab is closed, reloaded or follows a link, or a phone puts it away.
    const away = () => (latest.current.settle(), void latest.current.commit(false, true));
    // Before what else hears the page go, which sends or keeps what the file has by then.
    const offAway = onPageAway(away, undefined, true);
    return () => {
      offAway();
      latest.current.settle();
      void latest.current.commit(!!at.field && at.typed, true);
    };
  }, []);
  // Editors may handle keys and selections themselves.
  const { onKeyDown, onSelect, ...handlers } = place.handlers;
  return {
    ...handlers,
    onKeyDownCapture: onKeyDown,
    onSelectCapture: onSelect,
    value: shown,
    onFocus: (e: FocusEvent<Field>) => {
      at.field = e.currentTarget;
      handlers.onFocus(e);
      at.undo = ownUndo<Field>(e.currentTarget, BOX);
      at.typed = false;
      hold();
    },
    onChange: (e: ChangeEvent<Field>) => {
      hold();
      place.track();
      at.typed = true;
      put(line ? oneLine(e.target.value) : e.target.value);
      clearTimeout(at.pause);
      at.pause = setTimeout(() => void latest.current.commit(), PAUSE_MS);
    },
    onCompositionStart: () => void (at.composing = true),
    onCompositionEnd: (e: CompositionEvent<Field>) => {
      if (!at.composing) return;
      at.composing = false;
      if (e.currentTarget.value !== at.text) put(e.currentTarget.value);
      latest.current.hear();
    },
    onBlur: () => {
      handlers.onBlur();
      at.composing = false;
      at.field = null;
      latest.current.hear();
      latest.current.leave();
    },
  };
}
