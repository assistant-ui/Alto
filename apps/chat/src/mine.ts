// What Chat keeps for the person in this browser and nobody else (alto-ui/own-kept): the words not sent yet, and what goes
// with them. There from Chat's start on (main.tsx).
//
// The words in the box under an agent's conversation are nowhere else: whatever changes them does it here, and every box of
// that conversation shows what is here, in this window and in the others.
import type { Own } from "alto-ui/own-kept";
import type { Sent } from "./agents";
import { useSyncExternalStore } from "react";

export let mine!: Own;
export const mineIs = (own: Own) => void (mine = own);

const boxes = new Set<() => void>();
/** The boxes look again: something in them changed, or it is known anew whose they are. */
export const look = () => boxes.forEach((again) => again());
// Another window wrote.
addEventListener("storage", look);
const listen = (again: () => void) => (boxes.add(again), () => void boxes.delete(again));

/** How often somebody signed out while the page is open: what was under way for them is nobody's after that. */
let leavings = 0;
export const leaves = () => (leavings++, going.clear(), sending.clear(), look());

/** What was sent to an agent and doesn't stand in its conversation yet, the oldest first, in this page alone. `at`: when its host said that it has it. */
export type Sending = Sent & { at?: number };
const NONE: readonly Sending[] = [];
const sending = new Map<string, readonly Sending[]>();
/** Words that couldn't be sent and are in a box again, in the order they were sent, which may not be the order they came back in. */
const returned = new Map<string, readonly { place: number; text: string }[]>();
/** How many were sent: a message's place among them. */
let places = 0;
const joined = (...all: string[]) => all.filter((one) => one.trim()).join("\n\n");

/** Whose words go off with a new agent in their conversation, once the person says yes. */
const going = new Set<string>();

/** What is in the box of an agent's conversation, and what may be done with it from wherever, also once the box is closed. */
export function boxOf(host: string, thread: string) {
  const key = `agent:${host} ${thread}`;
  const read = () => mine.kept<string>(key) ?? "";
  const write = (words: string) => (mine.keep(key, words || undefined), look());
  const under = () => sending.get(key) ?? NONE;
  /** These stand in the conversation as its host tells it, or will never be told of. Whether any was still under way. */
  const landed = (ids: readonly string[]) => {
    const rest = under().filter((s) => !ids.includes(s.id));
    if (rest.length === under().length) return false;
    sending.set(key, rest);
    look();
    return true;
  };
  return {
    key,
    read,
    write,
    /** `words` are the agent's now: what was written after them stays. */
    sent(words: string) {
      const now = read().trimStart();
      if (now.startsWith(words)) write(now.slice(words.length).trimStart());
    },
    /** Takes the words out to send them: they stand in the conversation at once (`sending`). */
    take() {
      const message: Sent = { id: crypto.randomUUID(), text: read().trim() };
      const then = leavings;
      const place = places++;
      returned.delete(key);
      sending.set(key, [...under(), message]);
      write("");
      return {
        message,
        /** Its host has it. */
        had: () => (sending.set(key, under().map((s) => (s.id === message.id ? { ...s, at: Date.now() } : s))), look()),
        /**
         * It couldn't be sent. The rule: what comes back stands at the box's end in the order it was sent, below whatever the
         * person wrote, and what they wrote into or after is theirs, which nothing moves or splits. False: it stands in the
         * conversation all the same, or is nobody's any more.
         */
        back() {
          if (then !== leavings || !landed([message.id])) return false;
          const now = read();
          const all = returned.get(key) ?? [];
          const block = joined(...all.map(({ text }) => text));
          const same = block !== "" && (now === block || now.endsWith(`\n\n${block}`));
          const back = [...(same ? all : []), { place, text: message.text }].sort((a, b) => a.place - b.place);
          returned.set(key, back);
          write(joined(same ? now.slice(0, -block.length).replace(/\n\n$/, "") : now, ...back.map(({ text }) => text)));
          return true;
        },
      };
    },
    sending: under,
    landed,
    isGoing: () => going.has(key),
    goes: (on: boolean) => (on ? going.add(key) : going.delete(key), look()),
  };
}
/** That box, as it is now. */
export function useBoxOf(host: string, thread: string) {
  const box = boxOf(host, thread);
  return { ...box, text: useSyncExternalStore(listen, box.read), going: useSyncExternalStore(listen, box.isGoing), sending: useSyncExternalStore(listen, box.sending) };
}

// For an hour on December 29, 2026, the words to an agent were in the tab's own storage: gone with the tabs open then. This can go Jan 29, 2027.
try {
  for (const key of Object.keys(sessionStorage)) if (key.startsWith("draft ")) sessionStorage.removeItem(key);
} catch {
  // Not allowed: nothing is there.
}
