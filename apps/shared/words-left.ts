// What was typed in a page and its file doesn't have yet, for a page that saves text itself: kept in this browser for the
// person alone (alto-ui/own-kept), until the file has it. Each page keeps its own, under its name, and holds a lock of that
// name while it is open. Another page of the file takes it over once that one is gone: after a reload, or as the other
// tab closes. So no tab writes over what another keeps, or sends what that one is about to. As they sign out it goes with all that is theirs (alto-ui/own-kept), after Alto asked them.
import { tellKeepsUnsent } from "../../packages/sdk/src/page/keeps-unsent";
import { WORDS_LEFT } from "alto-ui/kept-names";
import { ownKept } from "alto-ui/own-kept";

/**
 * Keeps the words of `page` for `file`. `take` is given what each page that is gone left, and keeps it in this page before it
 * answers: then it is dropped there. The answer: `keep`, with undefined once the file has all; `now` as the page goes.
 */
export function wordsLeft<T>(file: string, page: string, take: (left: T) => Promise<void>): (words: T | undefined, now?: "now") => void {
  const prefix = `${WORDS_LEFT}${file}:`;
  const asked = new Set([page]);
  const look = () => {
    for (const other of own.keys(prefix)) {
      if (asked.has(other)) continue;
      asked.add(other);
      void navigator.locks.request(prefix + other, async () => {
        const left = own.kept<T>(prefix + other);
        if (left === undefined) return;
        await take(left);
        own.keep(prefix + other, undefined);
      });
    }
  };
  // Until it is known who it is there is nothing of theirs.
  const own = ownKept({ left() {}, known: look });
  void navigator.locks.request(prefix + page, () => new Promise(() => {}));
  // What another open tab begins to keep: this one is next in line for it.
  addEventListener("storage", (e: StorageEvent) => e.newValue && e.key?.includes(prefix) && look());
  look();
  return (words, now) => {
    if (words !== undefined) tellKeepsUnsent();
    own.keep(prefix + page, words, now);
  };
}
