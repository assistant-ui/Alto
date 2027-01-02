// Two people's changes to one text, in one text (a dump, a sticky, a note on a board): what each of them wrote stays.
// What becomes of the words both changed is decided here alone (lay). And how a field shows it while somebody types in it.
import { carriedOut } from "./error-text";
import { once } from "./find-again";
import { type Hunk, lineHunks } from "./line-hunks";
import { oneLine } from "./one-line";
import { byLines, holds, kept, rebase, stretch, wordsOf } from "./rebase";
import { countStillIn } from "./still-in";

/**
 * `mine`, changed from `base`, over the file as it is now (`theirs`): both changes (alto-ui/rebase). Where both changed
 * the same words theirs stay, and the lines written in `mine` go below, so nobody's words go. `move` takes an offset
 * in `mine` to the new text, for the caret. `line`: a text of one line (a table's cell): what two wrote in an empty one
 * stands side by side, `mine` first, as the file has it (alto-ui/tables' laidCell). `later`: of two alike, `mine` is the one
 * that came to the file later, and stands below (above, in one line): its page knows, once the file has answered the first
 * words from there. That answer is `below`: `mine` were the first words of their writer, and somebody else's stood there.
 */
export function lay(base: string, mine: string, theirs: string, line = false, later = line): { text: string; move: (offset: number) => number; below?: true } {
  if (beganTwice(base, mine, theirs, line)) return line ? { text: `${mine} ${theirs}`, move: (i) => i } : { text: `${theirs.trimEnd()}\n\n${mine}`, move: (i) => theirs.trimEnd().length + 2 + i, below: true };
  const [there, here] = mine === theirs ? [-1, -1] : [standsAt(base, theirs, line, !later), standsAt(base, mine, line, !line)];
  if (there >= 0) {
    const [above, after] = [theirs.slice(0, there), theirs.slice(there + base.length)];
    // All of it taken out: the blank lines around it go too.
    if (!mine.trim() && !line && above.trim() && after.trim()) return { text: `${above.trimEnd()}\n\n${after.trimStart()}`, move: () => above.trimEnd().length };
    return { text: above + mine + after, move: (i) => there + i };
  }
  // The other way round: what `mine` was put beside is what they changed.
  if (here >= 0) {
    const end = here + base.length;
    return { text: mine.slice(0, here) + theirs + mine.slice(end), move: (i) => (i <= here ? i : i >= end ? i + theirs.length - base.length : here + carried(base, theirs, i - here)) };
  }
  const both = rebase(base, mine, theirs);
  const { from, to, toB } = stretch(base, mine);
  // In what is being typed the caret stays there, and merged line by line in its line; anywhere else it stays with the words around it.
  if (!both.lost) return { text: both.text, move: (i) => (both.lines || ((to > from || toB > from) && i >= from && i <= toB) ? both.move(i) : carried(mine, both.text, i)) };
  if (!mine.slice(from, toB).trim()) return { text: theirs, move: (i) => Math.min(i, theirs.length) };
  const [start, end] = lines(mine, from, toB);
  const text = below(theirs, mine.slice(start, end));
  return { text, move: (i) => (text === theirs ? Math.min(i, text.length) : text.length - Math.min(end - start, Math.max(0, end - i))) };
}

/** The same for a text that is one line and stays one (a title): what would go below stands beside. */
export function layLine(base: string, mine: string, theirs: string): ReturnType<typeof lay> {
  const both = lay(base, mine, theirs, true);
  return { text: oneLine(both.text), move: (i) => oneLine(both.text.slice(0, both.move(i))).length };
}

/**
 * The same where a change may be laid over a text that has it already: a board kept in one browser lays its last ones again
 * (alto-ui/shared-kept), so does a draft's queue (alto-ui/begun, alto-ui/since), and an Undo pressed by two brings one text back. There, words begun in an empty text and found in this one
 * are the same words, not somebody else's like them.
 */
export const layAgain = (base: string, mine: string, theirs: string): string => (!base.trim() && has(theirs, mine) ? theirs : lay(base, mine, theirs).text);

/** The words of a comment and what the author started editing. `unanswered`: what else it may say in the file by then, as far as this page knows: its own saves without an answer, and what the field opened on. */
export type CommentEdit = { id: string; text: string; from: string; unanswered?: string[] };

/** The comments a page remembers its saves of: a field opened long ago is still saved from what came of them. */
const SAVED = 200;
/** `from`: what the last answered save left. `drafts`: what a field of this page may have been opened on. `out`: the saves that may be in the file, as no answer says. `sent`: how many wait for one. */
type CommentLine = { from: string; drafts: Set<string>; out: string[]; sent: number; waiting: (() => void)[] };

/**
 * A page's saves of its comments. One comment's go one after another, each made from what the one before left: a field can
 * close and open again on words that are still on their way. Without a connection none waits, and none as the page goes
 * away: a command that was sent is kept with the page's unsent changes, one that waits here would be lost.
 */
export class CommentSaves {
  #lines = new Map<string, CommentLine>();
  #online = true;

  constructor() {
    addEventListener("pagehide", () => this.#send());
    // They are the person's words, and go as the person signs out (own-kept.ts).
    addEventListener("message", (e: MessageEvent<{ type?: unknown } | null>) => {
      if (e.source !== window.parent || e.data?.type !== "alto:signing-out") return;
      this.#send();
      this.#lines.clear();
    });
  }

  get busy() {
    return [...this.#lines.values()].some((line) => line.sent > 0);
  }

  online(is: boolean) {
    this.#online = is;
    if (!is) this.#send();
  }

  /** All that wait, now. */
  #send() {
    for (const line of this.#lines.values()) for (const go of line.waiting.splice(0)) go();
  }

  save(edit: CommentEdit, send: (edit: CommentEdit) => Promise<unknown>, key = edit.id): Promise<void> {
    const line: CommentLine = this.#lines.get(key) ?? { from: edit.from, drafts: new Set(), out: [], sent: 0, waiting: [] };
    // The last saved stand last, and the first ones go.
    this.#lines.delete(key);
    this.#lines.set(key, line);
    for (const [old, { sent }] of this.#lines) if (this.#lines.size > SAVED && !sent) this.#lines.delete(old);
    return new Promise((done, failed) => {
      const go = () => {
        // A field opened on other words already includes what it saw of everybody's changes.
        if (!line.drafts.has(edit.from)) Object.assign(line, { from: edit.from, drafts: new Set(), out: [] });
        const text = edit.text.trim();
        line.drafts.add(edit.from).add(text);
        line.sent++;
        // Where the comment says just what the field opened on, somebody has put that back since: then it was made from that.
        const unanswered = [...line.out, ...(edit.from === line.from ? [] : [edit.from])];
        const answer = send({ ...edit, from: line.from, ...(unanswered.length && { unanswered }) });
        line.out.push(text);
        const answered = () => {
          line.sent--;
          if (!line.sent) line.waiting.shift()?.();
        };
        answer.then(
          () => {
            line.from = text;
            line.out.splice(0, line.out.indexOf(text) + 1);
            answered();
            done();
          },
          (e: unknown) => {
            if (carriedOut(e) !== "maybe" && line.out.includes(text)) line.out.splice(line.out.indexOf(text), 1);
            answered();
            failed(e);
          },
        );
      };
      if (!line.sent || !this.#online) go();
      else line.waiting.push(go);
    });
  }
}

/** An unanswered save can serve as the base when the file still has exactly those words. */
export const commentFrom = (edit: CommentEdit, current: string) =>
  Array.isArray(edit.unanswered) && edit.unanswered.includes(current) ? current : edit.from;

export function layComment(edit: CommentEdit, current: string, most: number): string {
  const { text } = edit;
  const from = commentFrom(edit, current);
  const words = typeof text === "string" ? text.trim() : "";
  if (!words || words.length > most) throw new Error(`A comment is 1 to ${most.toLocaleString("en-US")} characters.`);
  if (typeof from !== "string" || !from.trim() || from.length > most) throw new Error("The original comment is missing or invalid.");
  const next = lay(from, words, current).text;
  if (!next.trim()) throw new Error("Those changes together would leave the comment empty.");
  if (next.length > most) throw new Error("There is no room in that comment for what each of you wrote.");
  return next;
}

/**
 * Whether two who had nothing there both wrote something: two texts, not one, also where they are alike so far ("no" and
 * "not now"). In one line (`line`), where every key is sent, more than a letter alike is one text: it was put in whole.
 */
export const beganTwice = (was: string, mine: string, there: string, line = false): boolean => !was.trim() && !!mine.trim() && !!there.trim() && (!line || mine !== there || mine.trim().length === 1);

/**
 * Where all of `was` stands in `now` still, as lines of its own ("A" in "Alice\n\nA", not in "Alice"), or in one line
 * (`line`) as words of its own; -1 where it doesn't. What is changed from it changes there, not where its letters happen
 * to come in somebody else's. The last such place, or the `first`.
 */
export function standsAt(was: string, now: string, line = false, first = false): number {
  if (!was.trim()) return -1;
  const ends = (c: string | undefined) => c === undefined || (line ? !c.trim() : c === "\n");
  const next = (i: number) => (first ? now.indexOf(was, i + 1) : i ? now.lastIndexOf(was, i - 1) : -1);
  for (let i = first ? now.indexOf(was) : now.lastIndexOf(was); i >= 0; i = next(i)) if (ends(now[i - 1]) && ends(now[i + was.length])) return i;
  return -1;
}

/** From where to where the whole lines go that hold a stretch of `text`, so they can be read. */
const lines = (text: string, from: number, to: number): [number, number] => {
  const end = text.indexOf("\n", to);
  return [from && text.lastIndexOf("\n", from - 1) + 1, end < 0 ? text.length : end];
};

/** From where to where the whole lines of `mine` go that hold what was changed from `base`. */
function changedLines(base: string, mine: string): [number, number] {
  const { from, toB } = stretch(base, mine);
  return lines(mine, from, toB);
}

/** Whether the word of `base` that `at` is in, or right after (`before`) or before, became another one in `theirs`, or went: "colour" is still there in "color". */
function otherWord(base: string, theirs: string, at: number, before: boolean): boolean {
  const holding = (h: Hunk) => (before ? h.from < at && at <= h.to : h.from <= at && at < h.to);
  const line = lineHunks(base, theirs).find(holding);
  if (!line) return false;
  at -= line.from;
  const [was, now] = [base.slice(line.from, line.to), theirs.slice(line.fromB, line.toB)];
  const changed = lineHunks(was, now, wordsOf).find(holding);
  if (!changed) return false;
  let end = 0;
  const word = wordsOf(was).find((one) => (end += one.length) > at || (before && end === at))!;
  return countStillIn([word], wordsOf(now.slice(changed.fromB, changed.toB))) === 0;
}

/** Whether new typing in `mine` goes on in a word that somebody made another one in `theirs`: laid letter by letter it would join that. */
export function joinsOther(base: string, mine: string, theirs: string): boolean {
  const { from, to, toB } = stretch(base, mine);
  const touches = (a = "", b = "") => !!a.trim() && !!b.trim();
  if (from < to || !((touches(base[from - 1], mine[from]) && otherWord(base, theirs, from, true)) || (touches(mine[toB - 1], base[to]) && otherWord(base, theirs, to, false)))) return false;
  const [start, end] = lines(mine, from, toB);
  return !theirs.includes(base.slice(start, end - (toB - from)));
}

/** Both lines stay where the typing would join another word (joinsOther), else lay. */
export const layDocument = (base: string, mine: string, theirs: string): string => (joinsOther(base, mine, theirs) ? below(theirs, mine.slice(...changedLines(base, mine))) : lay(base, mine, theirs).text);

/** Where a caret in `was` is in `now`. */
const caretIn = (was: string, now: string, at: number) => kept(was, now, at, at)![0];

/**
 * What a text box waits with while an input method composes in it, once somebody else changed the document: any change to
 * the box would end the composition. `box`: what it says. `text`: the document, with their change. `move`: from an
 * offset in the box to `text`, through each change as it came.
 */
type Behind = { box: string; text: string; move: (offset: number) => number };

/** Somebody else's change made the document `text`. `b`: what the box waits with already; `move`: where the caller knows better than `kept` where a place went. */
const heardBehind = (b: Behind, text: string, move = (i: number) => caretIn(b.text, text, i)): Behind => ({ ...b, text, move: (i) => move(b.move(i)) });

/** The box says `box` now. `mine`, from `head` on in it, was changed from `base`, and goes in `theirs`. */
function typedBehind(b: Behind, box: string, base: string, mine: string, theirs: string, head = 0): Behind {
  const { from, to, toB } = stretch(b.box, box);
  const [text, both] = [layDocument(base, mine, theirs), lay(base, mine, theirs)];
  const typedTo = (i: number) => (both.text === text ? both.move(i - head) : caretIn(box, text, i));
  return { box, text, move: (i) => (i > from && i <= toB ? typedTo(i) : caretIn(b.text, text, b.move(i > toB ? i - toB + to : i))) };
}

/**
 * What a composition waits with where each of its inputs is laid over the same two texts: over the merged one, every step
 * of a syllable would stay. `box`, from `head` on to `tail` before its end, was changed from `over`, and goes in `theirs`.
 */
export type Waiting = Behind & { over: string; theirs: string; head: number; tail: number };
const composedPart = (b: Waiting) => b.box.slice(b.head, b.box.length - b.tail);
const laid = (b: Waiting) => layDocument(b.over, composedPart(b), b.theirs);

/** Somebody else made `base` into `theirs`, and the document `was` into `text`, while the box says `box`. `b`: what it waits with already. */
export function heardWaiting(b: Waiting | undefined, box: string, was: string, text: string, base = was, theirs = text): Waiting {
  const pair = waitsFor(b, box, was, text, base, theirs);
  return { ...pair, ...heardBehind({ box, text: was, move: b?.move ?? ((i) => i) }, laid(pair)) };
}

function waitsFor(b: Waiting | undefined, box: string, was: string, text: string, base: string, theirs: string): Waiting {
  const all = { box, text: was, move: (i: number) => i, head: 0, tail: 0 };
  if (!b) {
    // The first change may already move a saved step of the composition. Keep typing on that line.
    if (box !== base && base.trim()) {
      const [start, end] = changedLines(base, box);
      const tail = box.length - end;
      const line = box.slice(start, end);
      const old = base.slice(start, base.length - tail);
      const inLine = line.trim() && !line.includes("\n") && !old.includes("\n");
      if (inLine && standsAt(line, base) < 0 && standsAt(old, theirs) < 0 && once(`\n${theirs}\n`, `\n${line}\n`) >= 0)
        return { ...all, over: line, theirs, head: start, tail };
    }
    return { ...all, over: base, theirs };
  }
  // Theirs may have a step of the syllable by now, saved from here: it is taken out again, or the next one would come beside it.
  const without = rebase(base, b.theirs, theirs);
  if (!without.lost) {
    const same = { ...b, theirs: without.text };
    if (laid(same) === text) return same;
  }
  // They changed or moved that step too. Where its line can be found still, the typing goes on in it there.
  const part = composedPart(b);
  const [start, end] = changedLines(b.over, part);
  const line = part.slice(start, end);
  if (line.trim() && !b.theirs.includes(line) && text.includes(line)) return { ...all, over: line, theirs: text, head: b.head + start, tail: b.tail + part.length - end };
  return { ...all, over: box, theirs: text };
}

/** The box says `box` now. */
export const typedWaiting = (b: Waiting, box: string): Waiting => ({ ...b, ...typedBehind(b, box, b.over, composedPart({ ...b, box }), b.theirs, b.head) });

/**
 * What a field shows once the file answered: `sent`, changed from `base`, is in `theirs`, and `mine` is what was typed on
 * from it since. Where the file put the lines sent below somebody else's, the typing goes on in them there: laid like any
 * change, it would go where they stood before, into the other's words.
 */
export function layOn(base: string, sent: string, mine: string, theirs: string): ReturnType<typeof lay> {
  const was = stretch(base, sent);
  const [start, end] = lines(sent, was.from, was.toB);
  const [typed, put] = [stretch(sent, mine), sent.slice(start, end)];
  // Theirs may end in the same lines by itself: then nothing was put below (below).
  const itself = end < sent.length && sent.endsWith(`\n\n${put}`);
  if (theirs === sent || itself || !put.trim() || !theirs.endsWith(`\n\n${put}`) || (mine !== sent && (typed.from < start || typed.to > end))) return lay(sent, mine, theirs);
  const at = theirs.length - put.length;
  return { text: theirs.slice(0, at) + mine.slice(start, end + mine.length - sent.length), move: (i) => (i < start ? carried(sent, theirs, i) : at + Math.min(i, end + mine.length - sent.length) - start) };
}

/** Its lines, without the spaces that end them and the blank ones around it. */
const linesOf = (text: string) => `\n${text.split("\n").map((line) => line.trimEnd()).join("\n").replace(/^\n+|\n+$/g, "")}\n`;

/** Whether `own` has `text` already, as lines of its own: "no" isn't in "I know". */
export const has = (own: string, text: string) => linesOf(own).includes(linesOf(text));

/** Whether the file has a save. "below": they were the first words of their writer in an empty text, and somebody else's stood there by then, above them (lay). */
export type Kept = boolean | "below";
/** A save on its way: the words sent, and the file's they were changed from. */
export type Save = { from: string; text: string; n: number; before: Save[] };
/** The last of `saves`, which nobody answered, that `file` has (alto-ui/rebase's holds), so it isn't laid in twice. */
const lastIn = (saves: readonly Save[], file: string) => saves.filter((save) => holds(save.from, save.text, file)).at(-1);

/**
 * What the words in a field were changed from, while its saves go out and are answered, fail, or are never answered: a
 * save that failed may have reached the file all the same, which only shows in the file's next words. All there is to know
 * of a save on its way is here. One field, one Base.
 */
export class Base {
  #from: string;
  /** The saves that failed since the file was heard, and that it didn't have then: one may still show in its next words. */
  #unsure: Save[] = [];
  #n = 0;
  /** The first words in an empty text, while the file hasn't answered them. */
  #first?: Save;
  /** The file put them below somebody else's, which the field hasn't heard yet. */
  #below = false;

  constructor(file: string) {
    this.#from = file;
  }

  /** The file's words the field's are changed from now, or those last sent. */
  get from(): string {
    return this.#from;
  }

  /**
   * Whether the first words here aren't answered: until then nobody knows if somebody else's stand above them, maybe alike,
   * so nothing is heard and no other save goes.
   */
  get begins(): boolean {
    return !!this.#first;
  }

  /** The file says `file`: answers what the field's words were changed from, to lay the two together, and lay's `later`. */
  heard(file: string): { from: string; later: boolean } {
    const there = lastIn(this.#unsure, file);
    const heard = { from: there?.text ?? this.#from, later: this.#below };
    // One that isn't there may still show, with what somebody else wrote since around it.
    this.#unsure = there ? [] : this.#unsure.map((save) => ({ ...save, from: file, text: lay(save.from, save.text, file).text }));
    this.#below = false;
    this.#from = file;
    return heard;
  }

  /** The field's words go out. */
  sent(text: string): Save {
    // What failed before is in these words too: once they are in the file, that says nothing of the earlier save.
    const save = { from: this.#from, text, n: ++this.#n, before: this.#unsure };
    this.#unsure = [];
    this.#from = text;
    if (!save.from.trim() && text.trim()) this.#first = save;
    return save;
  }

  /** The file has the save, and with it whatever failed before it. */
  kept(save: Save, how: Kept = true): void {
    if (this.#first === save) this.#first = undefined;
    if (how === "below") this.#below = true;
    this.#unsure = this.#unsure.filter((other) => other.n > save.n);
  }

  /** The save failed, and the file says `file` now. Answers whether its words are to be laid into the field again: the file's were heard without them meanwhile. */
  failed(save: Save, file: string): boolean {
    if (this.#first === save) this.#first = undefined;
    const { from, text, before } = save;
    const there = lastIn([...before, save], file);
    if (this.#from === text) {
      this.#from = there?.text ?? from;
      this.#unsure = there ? [] : [...before, save];
      return false;
    }
    if (there === save) return false;
    this.#unsure = [...this.#unsure, { ...save, from: this.#from, text: lay(from, text, this.#from).text }];
    return true;
  }
}

/** `text` below `own`, or in its place when that is blank; `own` as it is when it has it already. */
export const below = (own: string, text: string) => (!text.trim() || has(own, text) ? own : own.trim() ? `${own.trimEnd()}\n\n${text}` : text);

/**
 * Where a caret at `at` in a text is once somebody else made it `now`. In a line that didn't change it stays there, however
 * many like it there are: lines put in right above it stay above. (`end`: the end of a selection. Those come after it.)
 * In a changed one it goes by the text around it (placed), and stays in its own line. Where that is another
 * line, and fewer than half the words of its line are in what changed, corrected ones too, the line was written anew: the caret stays in there.
 */
export function carried(was: string, now: string, at: number, end = false): number {
  const changed = lineHunks(`${was}\n`, `${now}\n`);
  const h = byLines(was, now, at, changed, end);
  if (typeof h === "number") return h;
  const to = placed(was, now, at);
  const start = lines(was, at, at)[0];
  const [old, anew] = [was.slice(h.from, h.to - 1).split("\n"), now.slice(h.fromB, Math.max(h.fromB, h.toB - 1)).split("\n")];
  if (h.fromB === h.toB || old.length !== anew.length) return to;
  const n = was.slice(h.from, start).split("\n").length - 1;
  const from = anew.slice(0, n).reduce((sum, line) => sum + line.length + 1, h.fromB);
  if (to >= from && to <= from + anew[n]!.length) return to;
  const there = changed.flatMap((h) => wordsOf(now.slice(h.fromB, h.toB))).filter((word) => word.trim());
  const words = wordsOf(old[n]!).filter((word) => word.trim());
  if (countStillIn(words, there) * 2 >= words.length) return to;
  return from + placed(old[n]!, anew[n]!, at - start);
}

/**
 * The same for a selection's two ends: what somebody put in right before it or right after it isn't in it, or typing over
 * it would take out words its writer hasn't seen.
 */
export function carriedSelection(was: string, now: string, start: number, end: number): [start: number, end: number] {
  if (start === end) return [carried(was, now, start), carried(was, now, end)];
  const till = carried(was, now, end, true);
  // It begins where its first letter is now.
  const first = String.fromCodePoint(was.codePointAt(start)!);
  const from = carried(was, now, start + first.length, true) - first.length;
  return [Math.min(now.startsWith(first, from) ? from : carried(was, now, start), till), till];
}

/** Where it is by the text around it: words they put in right there come after it. Where the words on both sides of it changed, it goes after what is there now. */
function placed(was: string, now: string, at: number): number {
  const typed = rebase(was, `${was.slice(0, at)}\0${was.slice(at)}`, now);
  if (!typed.lost) return Math.min(typed.move(at), now.length);
  // Typing right beside words that went is lost too. A caret there stays by the word on its other side.
  let by = 0;
  for (const h of lineHunks(was, now, wordsOf)) {
    if (at <= h.from) break;
    if (at < h.to) return h.toB;
    by = h.toB - h.to;
  }
  return at + by;
}

/**
 * Lays the file's newer text (`theirs`) over what a field shows (`mine`, changed from `from`), and puts the
 * result and the selection into the element itself. Answers what the field shows then. Whoever calls it sets what they
 * compare the next key with in the same step: a text the field gets only when React draws lets a key in between be
 * read as if its writer had taken out what they never saw. React's own next draw finds the text there already.
 * `base`: what `from` was changed from, where it is what this page sent last (layOn). `line`: it is one line (layLine).
 */
export function layInto(field: HTMLInputElement | HTMLTextAreaElement, from: string, mine: string, theirs: string, later = false, base?: string, line = false): string {
  const both = line ? layLine(from, mine, theirs) : base === undefined ? lay(from, mine, theirs, false, later) : layOn(base, from, mine, theirs);
  if (both.text === mine) return mine;
  const { selectionStart, selectionEnd } = field;
  const [start, end] = [both.move(selectionStart ?? 0), both.move(selectionEnd ?? 0)];
  // Words picked that somebody changed are picked no more: typing would take out what isn't seen yet.
  const picked = both.text.slice(start, end) === mine.slice(selectionStart ?? 0, selectionEnd ?? 0);
  field.value = both.text;
  if (document.activeElement === field) field.setSelectionRange(picked ? start : end, end);
  return both.text;
}
