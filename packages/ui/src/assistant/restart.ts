// What an app keeps only on its page, said once for both who ask before the page starts again: Alto, for a new build
// (alto.onRestart), and Dictate, the first time the microphone is allowed (dictate's mayRestart; alto.restart() asks nobody).
import { alto } from "@alto-os/sdk";

/** The app's word, as alto.onRestart takes it, without a wait: false, not now; true, all is saved; nothing, it can't tell. */
type Word = () => boolean | void;
const words = new Set<Word>();

/**
 * As alto.onRestart, for a word that needs no time to save: mayRestart() gives the same answer. `settled`: what Alto waits
 * for before it, as it asks (Sending's); false there is the answer.
 */
export function onRestart(word: Word, settled?: () => Promise<boolean>): () => void {
  words.add(word);
  const stop = alto.onRestart(settled ? async () => (await settled()) && word() : word);
  return () => (words.delete(word), stop());
}

/** What those words come to now, as Alto reads them: false when one says so, true when all do, else nothing. */
export function mayRestart(): boolean | undefined {
  const said = [...words].map((word) => word());
  return said.includes(false) ? false : said.length > 0 && said.every((s) => s === true) ? true : undefined;
}
