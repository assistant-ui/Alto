// Undo and Redo in a field that more than one person writes in. The browser's own steps say where in the text each change
// was, and go on saying it once somebody else has changed the text: they then put words where nobody typed them. Here a
// step is what its person took out and put in, and moves with each change of somebody else's, so it takes back theirs alone.
// What starts an Undo differs between Chromium, Safari and Firefox: a change here is tried in all three.
// What a page types into a field for its person (Tab in code) must send an input event, or it counts as somebody else's change.
// The steps are the page's, as the browser's are: after the last one in a field, Undo goes on in the field before.
// A page with changes that aren't typing, such as a block deleted, puts them among these (pageStep).
import { hunksOf } from "../text/line-hunks";
import { stretch, wordsOf } from "../text/rebase";
import { composing, MAC, shortcutKey } from "./keys";

/** From `from` to `to` goes, and `text` comes there. `before`: somebody else's words, that stood before what this person took out there, or after it. */
type Hunk = { from: number; to: number; text: string; before?: boolean };
/** A change of a text: its hunks in order, each with its places in the text before all of them. */
type Edit = Hunk[];

const apply = (edit: Edit, text: string) => edit.reduceRight((now, h) => now.slice(0, h.from) + h.text + now.slice(h.to), text);

/** The change that takes `edit`, made in `text`, back. */
function inverse(edit: Edit, text: string): Edit {
  let by = 0;
  return edit.map((h) => {
    const from = h.from + by;
    by += h.text.length - (h.to - h.from);
    return { from, to: from + h.text.length, text: text.slice(h.from, h.to) };
  });
}

/** `edit` once `other`, a change of the same text, was made first. `first`: whose words go first where both put some at one place. */
function after(edit: Edit, other: Edit, first: (h: Hunk, o: Hunk) => boolean): Edit {
  /** Where `at` is then; `past`: after what `other` puts right there. */
  const place = (at: number, past: (o: Hunk) => boolean) =>
    other.reduce((to, o) => to - Math.max(0, Math.min(o.to, at) - o.from) + (o.from < at || (o.from === at && past(o)) ? o.text.length : 0), at);
  const out: Edit = [];
  for (const h of edit) {
    if (h.text) {
      const at = place(h.from, (o) => !first(h, o));
      const [starts, ends] = [other.some((o) => o.to > o.from && o.from === h.from), other.some((o) => o.to > o.from && o.to === h.from)];
      out.push({ from: at, to: at, text: h.text, before: h.to > h.from || starts === ends ? h.before : starts });
    }
    // What it takes out: not what is gone already, and not what was put in between.
    let at = h.from;
    for (const o of [...other, { from: h.to, to: h.to, text: "" }]) {
      const end = Math.min(o.from, h.to);
      if (end > at) {
        const from = place(at, () => true);
        const last = out.at(-1);
        if (last && last.from === last.to && last.to === from) last.to = from + end - at;
        else out.push({ from, to: from + end - at, text: "" });
      }
      at = Math.max(at, Math.min(o.to, h.to));
    }
  }
  return out;
}

/** Whether the words this person's `own` puts in go before those `theirs` does, at the same place: right before what `own` takes out, theirs stay before it. */
const ownFirst = (own: Hunk, theirs: Hunk) => !(theirs.before ?? (own.to > own.from && theirs.to === theirs.from));

/** Where `now` differs from `was`, as one stretch that cuts no letter in two (an emoji is two characters). */
function differs(was: string, now: string): Hunk {
  let { from, to, toB } = stretch(was, now);
  const high = (c: string | undefined) => !!c && c >= "\ud800" && c <= "\udbff";
  if (high(was[from - 1])) from--;
  if (to < was.length && (high(was[to - 1]) || high(now[toB - 1]))) (to++, toB++);
  return { from, to, text: now.slice(from, toB) };
}

/** Somebody else's change: by words where it is more than one stretch, so what this person wrote between them stays theirs. */
function theirs(was: string, now: string): Edit {
  const all = differs(was, now);
  if (all.from === all.to || !all.text) return all.text || all.to > all.from ? [all] : [];
  const [a, b] = [wordsOf(was.slice(all.from, all.to)), wordsOf(all.text)];
  const words = (list: string[], from: number, to: number) => list.slice(from, to).join("");
  return hunksOf(a, b).map((h) => {
    const at = all.from + words(a, 0, h.from).length;
    const { from, to, text } = differs(words(a, h.from, h.to), words(b, h.fromB, h.toB));
    return { from: at + from, to: at + to, text };
  });
}

/** This person's change, which left the caret at `caret`: of a run of the same letters ("ll"), those at the caret came or went. */
function typed(was: string, now: string, caret: number): Hunk {
  const h = differs(was, now);
  const n = now.length - was.length;
  if (h.to > h.from && h.text) return h;
  const at = n > 0 ? caret - n : caret;
  if (at < 0 || at > h.from) return h;
  const there = n > 0 ? { from: at, to: at, text: now.slice(at, caret) } : { from: at, to: at - n, text: "" };
  return apply([there], was) === now ? there : h;
}

/** How a kind of field is read and written. `caret`: its end, in the text. `again`: the element drawn in place of one that went, if its steps go on there. */
export type Words<El extends HTMLElement> = { read: (el: El) => string; caret: (el: El) => number; write: (el: El, text: string, caret: number) => void; editable: (el: El) => boolean; again?: (el: El) => HTMLElement | null };

/** Takes a page's own change back, and answers what does it again, if anything does. False: not now, so the step stays. `text`: what the field it changed too (pageStep) is to say then. */
export type Take = (text?: string) => Take | false | void;
/** What one press takes back or does again. A run of typing is one, a change for each key. With both, `take` writes what `edits` say. */
type Step = { field?: Field; edits: Edit[]; take?: Take };
/** The most steps kept, as in a browser. */
const MOST = 1000;
const undos: Step[] = [];
const redos: Step[] = [];
/** The run of typing, or of deleting, that goes on while the next key is at `at`. Or a "drag": words dragged out, until they are put down. */
let run: { field: Field; kind: string; at: number; composed: boolean } | undefined;
const fields = new WeakMap<EventTarget, Field>();
/** This page writes a step into a field. */
let writing = false;
/** What was written in, the last one last: also what has an Undo of its own, such as the page in Pages. */
let written: HTMLElement[] = [];
/** The page has steps of its own. */
let paged = false;

class Field<El extends HTMLElement = any> {
  /** What it said when it was last looked at. */
  text: string;
  constructor(
    public el: El,
    readonly words: Words<El>,
  ) {
    this.text = words.read(el);
    fields.set(el, this);
  }

  /** The same field in another element: a paragraph made a heading. */
  move(el: El) {
    this.el = el;
    fields.set(el, this);
  }

  /** Goes on in the element drawn in place of its own, if that went. */
  seek() {
    const el = this.el.isConnected ? null : this.words.again?.(this.el);
    if (el) this.move(el as El);
  }

  /** Its steps go: its person gave up what they typed. */
  forget() {
    for (const steps of [undos, redos]) steps.splice(0, Infinity, ...steps.filter((step) => step.field !== this));
    if (run?.field === this) run = undefined;
    this.text = this.words.read(this.el);
  }

  /** This person changed it, by an input event of type `how`. */
  typed(how = "") {
    const [was, now] = [this.text, this.words.read(this.el)];
    if (now === was) return;
    this.text = now;
    const caret = this.words.caret(this.el);
    const h = typed(was, now, caret);
    const composed = /Composition/.test(how);
    const kind = composed || /^insert(Text|LineBreak|Paragraph)$/.test(how) ? "type" : /^deleteContent/.test(how) ? "delete" : "";
    // Words moved by a drag leave their place and come to the other one as two changes: one step.
    const dropped = how === "insertFromDrop" && run?.field === this && run.kind === "drag";
    const goesOn = dropped || (!!kind && run?.field === this && run.kind === kind && ((composed && run.composed) || (kind === "type" ? h.from === run.at && h.to === h.from : h.from === run.at || h.to === run.at)));
    const back = inverse([h], was);
    if (goesOn) undos.at(-1)!.edits.unshift(back);
    else undos.push({ field: this, edits: [back] });
    if (undos.length > MOST) undos.shift();
    redos.length = 0;
    const next = (run = { field: this, kind: how === "deleteByDrag" ? "drag" : kind, at: caret, composed });
    // The browser puts them down in the same task: what is dropped later is a step of its own.
    if (next.kind === "drag") setTimeout(() => run === next && (run = undefined));
  }

  /** Which step put in what stands at `at` now, counted from the last; undefined where none did. */
  #putBy(at: number): number | undefined {
    for (const [n, { edits }] of undos.filter((step) => step.field === this).toReversed().entries())
      for (const edit of edits) {
        if (edit.some((h) => at >= h.from && at < h.to)) return n;
        at += edit.reduce((by, h) => (h.to <= at ? by + h.text.length - (h.to - h.from) : by), 0);
      }
    return undefined;
  }

  /** The texts alone don't say which of two spaces came or went: not the one this person typed with a word, where another reads the same. */
  #whole(h: Hunk): Hunk {
    if (h.text && h.to > h.from) return h;
    const cuts = (at: number) => at > 0 && this.#putBy(at) !== undefined && this.#putBy(at) === this.#putBy(at - 1);
    const text = this.text;
    for (const by of [0, -1, 1])
      for (let { from, to, text: put } = h; ; ) {
        if (!cuts(from) && !cuts(to)) return { from, to, text: put };
        const run = put || text.slice(from, to);
        const c = by < 0 ? run.at(-1)! : run[0]!;
        if (!by || c.trim() || text[by < 0 ? from - 1 : to] !== c) break;
        if (put) put = by < 0 ? c + put.slice(0, -1) : put.slice(1) + c;
        [from, to] = [from + by, to + by];
      }
    return h;
  }

  /** It may say something else now, by somebody else's change: call it as soon as the field shows that. `stacks`: whose steps were made before it. */
  heard(stacks = [undos, redos]) {
    const [was, now] = [this.text, this.words.read(this.el)];
    if (now === was) return;
    const found = theirs(was, now);
    const whole = found.map((h) => this.#whole(h));
    // Moved into one another they would say something else.
    const change = apply(whole, was) === now ? whole : found;
    this.text = now;
    for (const steps of stacks) {
      let their = change;
      for (const step of steps.toReversed()) {
        if (step.field !== this) continue;
        step.edits = step.edits.map((own) => {
          const moved = after(own, their, ownFirst);
          their = after(their, own, (t, o) => !ownFirst(o, t));
          return moved;
        });
      }
    }
    if (run?.field === this) run.at = after([{ from: run.at, to: run.at, text: "|" }], change, ownFirst)[0]!.from;
  }
}

/** One Undo, or Redo. Whether there was a step for it. */
function press(back: boolean): boolean {
  const [from, to] = back ? [undos, redos] : [redos, undos];
  for (const step of from) step.field?.seek();
  // A field with a replacement may be between elements while the editor is closed.
  while (from.length) {
    const last = from.at(-1)!.field;
    if (!last || last.el.isConnected || last.words.again) break;
    from.pop();
  }
  // Not in a field out of sight, such as another tab's: its steps wait there.
  const at = from.findLastIndex(({ field }) => !field || (field.el.isConnected && field.el.getClientRects().length));
  const step = from[at];
  if (!step) return false;
  const { field, take } = step;
  if (!take) {
    if (!field?.words.editable(field.el)) return false;
    if (document.activeElement !== field.el) field.el.focus({ preventScroll: true });
  }
  field?.heard();
  from.splice(at, 1);
  run = undefined;
  const was = field?.text ?? "";
  let [text, caret] = [was, 0];
  const undone: Edit[] = [];
  for (const edit of step.edits) {
    const other = inverse(edit, text);
    text = apply(edit, text);
    if (other.length) (undone.unshift(other), (caret = other.at(-1)!.to));
  }
  const other: Step = { field, edits: undone };
  to.push(other);
  if (take) {
    // The page draws the field as it takes its change back: only what differs from `text` then is somebody else's.
    if (field) field.text = text;
    let again: ReturnType<Take> = undefined;
    try {
      again = take(field && text);
    } finally {
      // Never without what does it again, also where the page fails: its edits alone are half of the change.
      if (again) other.take = again;
      else to.pop();
    }
    if (again === false) {
      from.splice(at, 0, step);
      if (field) field.text = was;
    } else field?.heard(again ? undefined : [from]);
    return again !== false;
  }
  // Somebody else has taken all of it out already. Or a step of the page's own did, such as a menu pick of the "/…" typed for it: no press is for that.
  if (text === was) return !paged || press(back);
  field!.text = text;
  writing = true;
  try {
    field!.words.write(field!.el, text, caret);
    field!.el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: back ? "historyUndo" : "historyRedo" }));
  } finally {
    writing = false;
  }
  return true;
}

function listen() {
  // While a word is composed Undo is the browser's, which takes that word back.
  let composes = false;
  window.addEventListener("compositionstart", () => void (composes = true), true);
  window.addEventListener(
    "compositionend",
    (e) => {
      composes = false;
      // Firefox sends the last input after this, and the page may put in somebody else's words at once.
      fields.get(e.target!)?.typed("insertCompositionText");
    },
    true,
  );
  const write = ({ target }: Event) => {
    const el = target as HTMLElement;
    // Only what holds text: a checkbox, a slider and a select send input events too.
    if (el !== written.at(-1) && el.matches(":read-write")) written = [...written.filter((one) => one !== el && one.isConnected), el];
  };
  for (const type of ["beforeinput", "input"]) window.addEventListener(type, write, true);
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || composes || composing(e) || e.altKey || !(MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return;
    const pressed = shortcutKey(e);
    if (pressed !== "z" && (pressed !== "y" || MAC || e.shiftKey)) return;
    const el = e.target as HTMLElement;
    const here = fields.has(el);
    // With the focus in no field it goes on in the last one: Firefox starts no Undo of its own there. Another field has its own.
    if (!here && (el.isContentEditable || el.matches?.("input, textarea")) && !(paged && el.matches("[type=checkbox]"))) return;
    const back = pressed === "z" && !e.shiftKey;
    const last = written.findLast((one) => one.getClientRects().length);
    if (!here && last && !fields.has(last)) {
      // Asked as a browser asks: Safari and Firefox don't by themselves.
      if (!last.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: back ? "historyUndo" : "historyRedo" }))) e.preventDefault();
      return;
    }
    if (press(back) || here) e.preventDefault();
  };
  // After the page's own keys, which may have an Undo of their own (Design's canvas): put last at each key, as a page may add its later.
  window.addEventListener(
    "keydown",
    () => {
      window.removeEventListener("keydown", key);
      window.addEventListener("keydown", key);
    },
    true,
  );
  let asked = false;
  const history = (e: Event) => /^history(Undo|Redo)$/.exec((e as InputEvent).inputType)?.[1];
  // The browser's own, from its Edit menu or from another field: the step here is taken instead.
  window.addEventListener(
    "beforeinput",
    (e) => {
      const how = history(e);
      if (!how || composes || !fields.has(e.target!)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // Safari asks for each of the changes its one step holds.
      if (asked) return;
      asked = true;
      setTimeout(() => (asked = false));
      press(how === "Undo");
    },
    true,
  );
  // Before the page hears of it.
  window.addEventListener(
    "input",
    (e) => {
      const field = !writing && fields.get(e.target!);
      if (!field) return;
      const how = history(e);
      if (!how || composes) return field.typed((e as InputEvent).inputType);
      // Chromium doesn't ask first where a page or an extension starts it: what it did goes.
      e.stopImmediatePropagation();
      if (field.words.read(field.el) !== field.text) field.words.write(field.el, field.text, field.text.length);
      press(how === "Undo");
    },
    true,
  );
}

let listens = false;
/** Undo and Redo in `el` are this page's own from now on. Call it as the person comes into the field, and its `heard` whenever its text may have changed. */
export function ownUndo<El extends HTMLElement>(el: El, words: Words<El>): Field<El> {
  if (!listens) listen();
  listens = true;
  if (!fields.has(el)) for (const { field } of [...undos, ...redos]) field?.seek();
  const field = fields.get(el);
  field?.heard();
  // What is typed after the caret left and came back is a step of its own.
  run = undefined;
  return field ?? new Field(el, words);
}

/** A change the page makes that is no typing, the last thing done: Undo takes it back in its turn. `el`: a field that it has say `text`, not drawn yet. */
export function pageStep(take: Take, el?: HTMLElement | null, text = "") {
  if (!listens) listen();
  listens = paged = true;
  const field = el ? fields.get(el) : undefined;
  undos.push({ field, edits: field ? [inverse([differs(field.text, text)], field.text)] : [], take });
  if (field) field.text = text;
  if (undos.length > MOST) undos.shift();
  redos.length = 0;
  run = undefined;
  written = [];
}

type Box = HTMLInputElement | HTMLTextAreaElement;
/** Where a caret is: `see` gets where the words before it end, in a copy of the box (less its scrollbar) that lies over it while `see` runs. */
export function atCaret(el: Box, caret: number, see: (end: HTMLElement, copy: HTMLElement) => void) {
  const [copy, end, style] = [document.createElement("div"), document.createElement("span"), getComputedStyle(el)];
  for (const name of ["font", "letter-spacing", "line-height", "padding", "border", "box-sizing", "tab-size", "white-space", "overflow-wrap", "word-break", "text-indent"]) copy.style.setProperty(name, style.getPropertyValue(name));
  Object.assign(copy.style, { position: "absolute", visibility: "hidden", left: `${el.offsetLeft}px`, width: `${el.clientWidth + 2 * el.clientLeft}px` });
  end.textContent = "\u200b";
  copy.append(el.value.slice(0, caret), end);
  el.parentElement!.append(copy);
  see(end, copy);
  copy.remove();
}
/** Scrolls to the caret, as the browser does for its own steps and not for a selection a page sets. */
function reveal(el: Box, caret: number) {
  if (el instanceof HTMLInputElement) return;
  atCaret(el, caret, (end, copy) => {
    const [top, bottom] = [end.offsetTop, end.offsetTop + end.offsetHeight];
    if (top < el.scrollTop) el.scrollTop = top;
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
    copy.style.top = `${el.offsetTop - el.scrollTop}px`;
    end.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
}

/** An input or a textarea. */
export const BOX: Words<Box> = {
  read: (el) => el.value,
  caret: (el) => el.selectionEnd ?? el.value.length,
  editable: (el) => !el.readOnly && !el.disabled,
  // By setRangeText, which React hears of: it takes a set `value` for its own.
  write(el, text, caret) {
    const { from, to, toB } = stretch(el.value, text);
    el.setRangeText(text.slice(from, toB), from, to);
    el.setSelectionRange(caret, caret);
    reveal(el, caret);
  },
};
