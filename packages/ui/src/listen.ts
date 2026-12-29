// The browser's own speech recognition, where it has one (Chrome and Edge, whose maker turns the sound into text, and
// Safari), into a text field. An app's page has it by dictate.ts, which asks for the microphone; Alto's own, as it is.
import { flushSync } from "react-dom";

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (e: { error: string }) => void;
  onend: () => void;
  start(): void;
  stop(): void;
}
const Recognizer = (window as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }).SpeechRecognition ?? (window as { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition;
export const canDictate = !!Recognizer;

/**
 * Listens. What is said goes after the words in the field `into`, which `write` sets. A field the person changes meanwhile
 * is theirs: that ends it, with all that is in the field by then. `ended`: why it is over, in words where something is
 * wrong. `stop` still takes the last words, on their way as it is pressed; `drop` takes none, for a field that is sent. `refused`: the browser gave no microphone, and it answers why it is over then.
 */
export function listen({ into, write, ended, refused: onRefused }: { into: HTMLElement & Pick<HTMLTextAreaElement, "value" | "selectionStart" | "selectionEnd" | "setSelectionRange">; write: (text: string) => void; ended: (problem?: string) => void; refused: () => Promise<string | undefined> }): { stop(): void; drop(): void } {
  const r = new Recognizer!();
  r.lang = navigator.language;
  r.continuous = true;
  r.interimResults = true;
  let problem: string | undefined;
  let refused = false;
  let dropped = false;
  const drop = () => ((dropped = true), r.stop());
  const before = into.value;
  let wrote = before;
  into.addEventListener("input", drop);
  r.onresult = (e) => {
    if (dropped) return;
    const said = Array.from(e.results, (one) => one[0]!.transcript).join(" ").replace(/\s+/g, " ").trim();
    // Changed by something other than typing, such as a menu, or no longer on the page: its words may be elsewhere by now.
    if (into.value !== wrote || !into.isConnected) return drop();
    const { selectionStart: from, selectionEnd: to } = into;
    const within = from < wrote.length;
    flushSync(() => write(before + (said && /\S$/.test(before) ? " " : "") + said));
    // New words would leave the caret at their end.
    if (within && document.activeElement === into) into.setSelectionRange(from, to);
    wrote = into.value;
  };
  r.onerror = ({ error }) => {
    if (error === "not-allowed" || error === "service-not-allowed") refused = true;
    else if (error === "audio-capture") problem = "No microphone was found.";
    else if (error !== "no-speech" && error !== "aborted") problem = "Dictation stopped: this browser's speech service didn't answer.";
  };
  r.onend = () => {
    into.removeEventListener("input", drop);
    void (refused ? onRefused() : Promise.resolve(problem)).then(ended, () => ended("Dictation didn't start. Try again."));
  };
  r.start();
  return { stop: () => r.stop(), drop };
}
