// Words on the board: inline editing, merging concurrent edits (alto-ui/lay), coalescing typing into one step of undo,
// and fitting an item's height to its words.
import { carriedOut, errorText } from "alto-ui/error-text";
import type { Toast } from "alto-ui/kit";
import { lay, type Kept } from "alto-ui/lay";
import { rebase } from "alto-ui/rebase";
import { useRemovedWords } from "alto-ui/removed-words";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MAX_CHARS, MAX_SIDE, type Item } from "../shared/board";
import type { ById } from "../shared/geometry";
import type { Send } from "./board";
import type { Drawing } from "./draw";
import type { BoardHistory, Changed, Step } from "./history";
import { resumeAt, type OnText, type Wordy } from "./items";
import { newId, observed } from "./ops";
import { useEvent } from "./use-event";

export const hasWords = (item: Item): item is Wordy => item.kind === "shape" || item.kind === "note" || item.kind === "text";

export function useBoardWords({
  real,
  canEdit,
  send,
  history,
  holding,
  drawingParts,
  top,
  setSel,
  setToasts,
  movingOut,
  begun,
}: {
  real: ById;
  canEdit: boolean;
  send: Send;
  history: BoardHistory;
  holding: () => boolean;
  drawingParts: Drawing["parts"];
  top: () => number;
  setSel: (ids: string[]) => void;
  setToasts: (toasts: Toast[]) => void;
  movingOut?: () => boolean;
  begun?: () => boolean;
}) {
  const [editing, setEditing] = useState<string>();

  /**
   * The words being written, from when they were first given to the board until the caret leaves them. `text`, `h`: what the
   * item had before them, or what someone else gave it since; `set`: what this page gave it last, and what that was
   * changed `from` until the file has it; `step`: the one step of undo for all of it.
   */
  const typing = useRef<{ id: string; text: string; h: number; set?: { text: string; h: number; from?: string }; step?: Step }>(undefined);
  /** The items words were written in here, as they last were. `key`: what useRemovedWords knows one by, another each time it changes, or it would take one that came back for the one removed before. */
  const wrote = useRef(new Map<string, { item: Wordy; key: string }>());
  useLayoutEffect(() => {
    const item = editing && real.get(editing);
    if (item && hasWords(item)) wrote.current.set(item.id, { item, key: newId() });
  }, [editing, real]);
  /** The item that went while its words were written, with no new one to go on in: letters typed on are no shortcuts, until a press, Escape, Tab, a command, or something is picked. */
  const lost = useRef<string>(undefined);
  useEffect(() => {
    if (!editing) return;
    lost.current = real.has(editing) ? undefined : editing;
    if (lost.current) setEditing((now) => (now === editing ? undefined : now));
  }, [editing, real]);
  /** Adds a new item with somebody's words. `caret`: where it was in them, to go on there. */
  const addWith = async (next: Wordy, caret?: number) => {
    if (caret !== undefined) {
      resumeAt.set(next.id, caret);
      setSel([next.id]);
      setEditing(next.id);
    }
    let refused: unknown;
    const took = history.run({ add: [next] }, true, real, undefined, (e) => (refused = e));
    const step = history.lastStep()!;
    if (!(await took) || refused) {
      if (!carriedOut(refused)) history.dropStep(step);
      throw refused;
    }
  };
  /** The key of the removed item that each new one is made for, until the file has it. Refused, it stays: what was written in the new one is the removed one's again. */
  const making = useRef(new Map<string, string>());
  const resume = useRef<number>(undefined);
  const removed = useRemovedWords<Wordy>("item", {
    change: async (id, text, from) => {
      let refused: unknown;
      let below = false;
      const changed: Changed = (ids, under) => {
        if (ids && !ids.includes(id)) refused = new Error("Someone removed that item.");
        below = !!under?.includes(id);
      };
      await history.run({ change: [{ id, text }], was: { [id]: from } }, false, real, changed, (e) => (refused = e));
      if (refused) throw refused;
      return below ? { below } : undefined;
    },
    add: async ({ group: _, lock: __, ...item }, text, id) => {
      making.current.set(id, item.id);
      await addWith({ ...item, id, text, z: top() + 1 }, resume.current);
      making.current.delete(id);
      return id;
    },
    has: (id) => real.has(id),
  });
  /** The words written in an item that somebody removed meanwhile go in a new one, and the caret with them if it is still there. */
  const keepWords = useEvent(async (id: string, text: string, from: string, caret?: number): Promise<Kept> => {
    const was = wrote.current.get(id);
    if (!was || !text.trim()) return true;
    const key = making.current.get(id);
    resume.current = !key && [editing, lost.current].includes(id) ? caret : undefined;
    const kept = removed.write({ ...was.item, id: key ?? was.key }, text, from);
    resume.current = undefined;
    return kept.catch((e: unknown) => {
      setToasts([{ id: Date.now(), text: errorText(e) }]);
      return false;
    });
  });
  /** Those of an item with no room for what each of two wrote go in one beside it. */
  const keepBeside = useEvent(async (id: string, text: string, caret?: number): Promise<Kept> => {
    const { group: _, lock: __, ...item } = real.get(id) as Wordy;
    const no = "There is no room there for what each of you wrote.";
    try {
      await addWith({ ...item, id: newId(), text, x: item.x + 24, y: item.y + 24, z: top() + 1 }, caret);
    } catch (e) {
      removed.say({ problem: true, text: `${no} ${errorText(e)}` }, text);
      return carriedOut(e) === "no";
    }
    setToasts([{ id: Date.now(), text: `${no} Yours is in a new one.` }]);
    return true;
  });
  const latest = useEvent((id: string) => real.get(id) as Wordy | undefined);
  /** What was written in an item (Given): text the caret left with no words goes. */
  const onText = useEvent<Parameters<OnText>, ReturnType<OnText>>(async (id, typed, need, how, from, caret) => {
    if (how === "left") setEditing(undefined);
    if (how === "pause" && movingOut?.()) return false;
    const item = real.get(id) as Wordy | undefined;
    const now = typing.current?.id === id ? typing.current : { id, text: "", h: 0 };
    typing.current = how === "left" ? undefined : now;
    const to = how === "left" ? undefined : caret;
    if (!item) {
      if (typed === undefined) return true;
      // Those of a save with no answer yet may not be in the file either.
      const since = typed === from ? (now.set?.from ?? from) : from;
      now.set = undefined;
      return keepWords(id, typed, since, to);
    }
    if (!hasWords(item)) return true;
    // What someone else wrote in it since is in what it had before, too, or undo would take their words as well.
    if (item.text !== now.set?.text) {
      const before = now.set && rebase(now.set.text, item.text, now.text);
      now.text = !before || before.lost ? item.text : before.text;
    }
    if (item.h !== now.set?.h) now.h = item.h;
    const laid = typed === undefined ? { text: item.text, below: undefined } : lay(from, typed, item.text);
    const { text } = laid;
    if (typed !== undefined && text.length > MAX_CHARS) return keepBeside(id, typed, to);
    if (item.kind === "text" && !text.trim()) {
      if (!now.text) history.dropItem(id);
      else if (now.step) history.dropStep(now.step);
      return history.run({ remove: [id] }, !!now.text, new Map(real).set(id, { ...item, text: now.text, h: now.h }));
    }
    const h = item.kind === "shape" ? item.h : Math.max(now.h, need);
    const recorded = !!now.step && history.hasStep(now.step);
    const fold = () => void (how === "left" && item.kind === "text" && !now.text && history.fold(id, now.step!));
    if (recorded) {
      // Only what the typing changed: a size or words someone else gave it since stay, undone or done again.
      const put = (to: { text: string; h: number }, from: string) => ({ change: [{ id, ...(text !== now.text ? { text: to.text } : {}), ...(h !== now.h ? { h: to.h } : {}) }], was: { [id]: from } });
      now.step!.undo = observed(put(now, text), new Map([[id, { ...item, text, h }]]));
      now.step!.redo = observed(put({ text, h }, now.text), new Map([[id, { ...item, h: now.h }]]));
      // All of it is someone else's by now: nothing to undo.
      if (text === now.text && h === now.h) history.dropStep(now.step!);
      fold();
    }
    if (text === item.text && h === item.h) return true;
    const op = { change: [{ id, ...(text !== item.text ? { text } : {}), ...(h !== item.h ? { h } : {}) }], was: { [id]: item.text } };
    const set: typeof now.set = (now.set = { text, h, from });
    // The first words here, and somebody else's stand above them already: on this page, or as the file says.
    let below = !!laid.below;
    const changed: Changed = (ids, under) => {
      if (under?.includes(id)) below = true;
      if (typed === undefined || text === item.text || !ids || ids.includes(id)) return;
      // Newer words have these in them.
      if (now.set !== set) return;
      now.set = undefined;
      const theirs = latest(id)?.text;
      void (theirs !== undefined && lay(from, typed, theirs).text.length > MAX_CHARS ? keepBeside(id, typed) : keepWords(id, typed, from, to));
    };
    const took = history.run(op, !recorded, real, changed);
    void took.then((ok) => ok && (set.from = undefined));
    if (!recorded) {
      now.step = history.lastStep();
      fold();
    }
    return (await took) && (below ? "below" : true);
  });
  /**
   * An item's words came to another height than it has: a text is as tall as its words, a note at least. It grows on
   * any page that can write, and comes down only on the one that changed it, so two pages that measure a pixel apart
   * never take turns. Those of one draw are measured together once all their words are in, and go as one change: measured
   * each by itself, every one lays out the page again, and each change works out the whole board again.
   */
  const fits = useRef<[Item, () => number][]>([]);
  const fitAll = useEvent(() => {
    const change = fits.current.splice(0).flatMap(([item, need]) => {
      // Not one that is being drawn, that anyone has in hand, or that is on its way (Stage): only as the board has it.
      if (!canEdit || holding() || drawingParts.has(item.id) || real.get(item.id) !== item) return [];
      const h = need();
      // The board refuses a taller one, and all that goes with it.
      if (Math.abs(h - item.h) < 1 || h > MAX_SIDE || begun?.() === false) return [];
      return h > item.h || (item.kind === "text" && history.wasTouched(item.id)) ? [{ id: item.id, h }] : [];
    });
    for (const { id, h } of change) history.fitted(real.get(id)!, h);
    if (change.length) send.change(change, undefined, observed({ change }, real).seen).catch(() => {});
  });
  const onFit = useEvent((item: Item, need: () => number) => {
    if (fits.current.push([item, need]) === 1) queueMicrotask(fitAll);
  });

  return { editing, setEditing, onText, onFit, removed, lost };
}
