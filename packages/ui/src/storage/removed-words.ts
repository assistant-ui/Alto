// Words somebody is writing in a thing (a note, a sticky) that another person removes meanwhile: they go in a new one,
// or are there to copy. Beside useSharedDraft, whose `save` is `write` here.
import { useEffect, useState } from "react";
import { onSigningOut, untilSignOut } from "./on-page-away";
import { copyText } from "../input/clipboard";
import type { Toast } from "../kit/toasts";
import { carriedOut, errorText, refusedAs } from "../text/error-text";
import type { Kept } from "../text/lay";

/**
 * What is made instead of a removed thing: `made`, once the file has it, and `adding` while a try isn't answered. `key` is
 * the same from try to try, and so is `sent` from the first one that may be in the file. `by` is the newest save it was
 * for, and `words` are the last ones that went in it.
 */
type Instead<Id> = { key: string; notice: number; by: number; sent?: string; adding?: Promise<Id>; made?: Id; words?: string };

/** Notes that hand somebody their words back. The page shows `toasts` (the kit's Toasts). */
export function useWordNotes() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  useEffect(() => onSigningOut(() => setToasts([])), []);
  /** Says it, with `words` to copy. Said again under the same `id`, it takes the place of the first. */
  const say = (said: Omit<Toast, "id">, words?: string, id = Math.random()) => {
    const left = untilSignOut();
    const put = (toast: Omit<Toast, "id">) => {
      if (!left.aborted) setToasts((all) => [...all.filter((t) => t.id !== id), { ...toast, id }]);
    };
    // Pressed, the notice closes: where the copy fails it comes back.
    const whole: Omit<Toast, "id"> = words ? { ...said, action: { label: "Copy your words", run: () => void copyText(words).then(() => put({ text: "Copied", good: true }), () => put(whole)) } } : said;
    put(whole);
  };
  return { toasts, say, close: (id: number) => setToasts((all) => all.filter((t) => t.id !== id)) };
}

/**
 * `thing`: what the page calls one. `change` writes in one, refused as "not-found" where it is gone; `add` makes the new
 * one with the words and answers its id: tried again under the same `key`, it isn't added twice. `has`: whether the page
 * has it, for a file that may not refuse. The page shows `toasts` (the kit's Toasts).
 */
export function useRemovedWords<T extends { id: string | number }>(
  thing: string,
  { change, add, has = () => true }: { change: (id: T["id"], text: string, from: string) => Promise<unknown>; add: (gone: T, text: string, key: string) => Promise<T["id"]>; has?: (id: T["id"]) => boolean },
) {
  const { toasts, say, close } = useWordNotes();
  const fresh = () => ({ left: untilSignOut(), taken: new Set<T["id"]>(), saves: 0, sent: new Map<T["id"], string>(), instead: new Map<T["id"], Instead<T["id"]>>() });
  const [at, reset] = useState(fresh);
  useEffect(() => onSigningOut(() => reset(fresh())), []);
  const write = async (one: T, text: string, from: string): Promise<Kept> => {
    if (at.left.aborted) return false;
    const by = ++at.saves;
    // The save that sent the words these were changed from isn't answered, so they may not be in the file.
    const unsure = at.sent.get(one.id) === from.trim();
    at.sent.set(one.id, text);
    const to = async (id: T["id"], was = from): Promise<Kept> => {
      const answer = (await change(id, text, was)) as { below?: true } | undefined;
      if (at.sent.get(one.id) === text) at.sent.delete(one.id);
      return answer?.below ? "below" : true;
    };
    if (has(one.id))
      try {
        return await to(one.id);
      } catch (e) {
        if (at.left.aborted) return false;
        // Refused for something else, it may be gone by now too.
        if (refusedAs(e) !== "not-found" && (!refusedAs(e) || has(one.id))) throw e;
      }
    // Another save may be making the new one.
    for (let adding; (adding = at.instead.get(one.id)?.adding); ) await adding.catch(() => {});
    if (at.left.aborted) return false;
    if (at.taken.has(one.id)) return true;
    const tried = at.instead.get(one.id);
    // Answered late: a newer save has gone, or says why it couldn't.
    if (tried && tried.by > by) return true;
    if (tried) tried.by = by;
    if (tried?.made !== undefined) {
      const was = unsure ? tried.words : from;
      tried.words = text;
      return to(tried.made, was);
    }
    // All that was written is in the file, or was until somebody removed it.
    if (!text || (!tried && !unsure && text === from.trim())) throw new Error(`Someone removed that ${thing}.`);
    const next: Instead<T["id"]> = tried ?? { key: crypto.randomUUID(), notice: Math.random(), by };
    at.instead.set(one.id, next);
    const { sent = text } = next;
    try {
      next.made = await (next.adding = add(one, sent, next.key));
    } catch (e) {
      if (at.left.aborted) return false;
      const unclear = !!carriedOut(e);
      if (unclear) next.sent = sent;
      say({ problem: true, text: `Someone removed that ${thing} while you wrote in it, ${unclear ? "and it isn't clear whether your words went in a new one, as the connection ended. Look before you paste them." : `and your words couldn't go in a new one. ${errorText(e)}`}` }, text, next.notice);
      return false;
    } finally {
      next.adding = undefined;
    }
    if (at.left.aborted) return false;
    say({ text: `Someone removed that ${thing} while you wrote in it. Your words are in a new one.` }, undefined, next.notice);
    next.words = text;
    return sent === text || to(next.made, sent);
  };
  return {
    toasts,
    say,
    close,
    write,
    /** Removes one from this page: words still on their way to it go with it. */
    take: async (id: T["id"], remove: () => Promise<unknown>) => {
      at.taken.add(id);
      await remove().catch((e: unknown) => {
        // One that wasn't refused may still go through.
        if (refusedAs(e)) at.taken.delete(id);
        throw e;
      });
    },
  };
}
