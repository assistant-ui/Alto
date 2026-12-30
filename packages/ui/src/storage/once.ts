// A press that adds something, tried again after the connection ended, adds it once. Each try carries one id until the
// file answers, and the file takes an id once (alto-ui/once-host, or an id of what is added). Statewire (0.38.7) keeps a
// command that never left and would send it once connected again, though the page said it failed: that one is taken back.
import { useCallback, useEffect, useRef, useState } from "react";
import { carriedOut, refusedAs } from "../text/error-text";
import { keep, kept } from "./kept";
import { ONCE_MS } from "./once-host";

/** useStatewire's `outbox`, the part read here: this package has no Statewire of its own. */
interface Outbox {
  entries: readonly { id: string; command: { params: readonly unknown[] } }[];
  remove(id: string): void;
}

/** How long an id is. */
const UUID = 36;
/** An id, when it was first sent, how many times it was tried, and whether one of those may have reached the file. */
type Try = { id: string; at: number; n?: number; left?: true };

/** What to say where nobody knows whether it was done, and doing it again is safe. */
export const TRY_AGAIN = "This wasn't confirmed, as the connection ended. Try again once it is back: it is done only once.";

/**
 * Sends what `key` names (a box, a dialog) with an id that stays the same from try to try, until the file answers it, or
 * refuses it as "already": done, with something else in it. Refused for another reason, nothing was done now, but an
 * earlier try may have been, so the id stays. `id` is a parameter of the command, or begins one: several things sent
 * under one key are `${id}/0`, `${id}/1`. Where the connection ended first, it
 * throws TRY_AGAIN. `as`: the id a first try goes under, for what has one already; an earlier try's id goes first. `keepId`: the id outlives the page, as what the person wrote in that box does (alto-ui/own-kept).
 *
 * `lastWins`: a later press may ask for something else (Allow, then Don't allow; Format, then Clear). The presses share a
 * key and each sends its number `n` too: an earlier one may still arrive after it, and the file leaves that out
 * (Once's newest). Where an earlier one may have reached the file, a later one that never left isn't taken back: it
 * goes once connected again, or the earlier one would stand.
 */
export function useOnce(outbox: Outbox, { keepId = false } = {}) {
  const ids = useRef(new Map<string, Try>()).current;
  /** The ids of tries that failed: what waits with one is taken back, as soon as the outbox lists it. */
  const failed = useRef(new Set<string>()).current;
  const [, again] = useState(0);
  useEffect(() => {
    for (const entry of outbox.entries) {
      if (!entry.command.params.some((p) => typeof p === "string" && failed.has(p.slice(0, UUID)))) continue;
      try {
        outbox.remove(entry.id);
      } catch {
        // On its way: the file takes its id once.
      }
    }
  });
  return useCallback(async <T>(key: string, send: (id: string, n: number) => Promise<T>, { lastWins = false, as }: { lastWins?: boolean; as?: string } = {}): Promise<T> => {
    const name = `once:${key}`;
    // What is kept first: another tab may have tried since.
    const last = () => (keepId ? kept<Try>(name) : undefined) ?? ids.get(key);
    const before = last();
    const n = (before?.n ?? 0) + 1;
    const now: Try = before && before.at > Date.now() - ONCE_MS ? { ...before, n } : { id: as ?? crypto.randomUUID(), at: Date.now(), n };
    const { id } = now;
    ids.set(key, now);
    if (keepId) keep(name, now, "now");
    const over = () => {
      // A later press is still on its way: the next one comes after it.
      if (last()?.n !== n) return;
      ids.delete(key);
      if (keepId) keep(name, undefined);
    };
    failed.delete(id);
    try {
      const answer = await send(id, n);
      over();
      return answer;
    } catch (e) {
      if (refusedAs(e) === "already") over();
      const did = carriedOut(e);
      if (!did) throw e;
      if (!(lastWins && did === "no" && now.left)) failed.add(id);
      if (did === "maybe" && last()?.n === n) {
        now.left = true;
        if (keepId) keep(name, now, "now");
      }
      again((n) => n + 1);
      throw new Error(TRY_AGAIN, { cause: e });
    }
  }, [ids, failed, keepId]);
}
