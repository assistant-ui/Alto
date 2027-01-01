// Alto's own assistant, in the corner of an app: its eyes, which open it beside the page. Images has no other. Pages, Design,
// Baseline and Registry show them where Alto says that it works in this file (useAltoReady), and elsewhere, as in Alto Mini, for a
// person who picked another assistant, or while they can't have it work in files, their own as before (alto-ui/ask-alto).
import { alto } from "@alto-os/sdk";
import { Download01Icon } from "@hugeicons/core-free-icons";
import { useSyncExternalStore } from "react";
import { AgentDots, IconButton, Tip } from "../kit";
import { download } from "../storage/unsaved";
import { Assistant, useAssistant, wordsOf, type Turn } from "./assistant";
import "./alto-eyes.css";

let [ready, opens] = [false, false];
const { onReady, open } = alto.experimental.assistant;
const subscribe = (changed: () => void) => onReady((now, panel) => (([ready, opens] = [now, panel]), changed()));
/** Whether Alto's assistant works in this file, with what the page offers it (alto.experimental.assistant.offer). */
export const useAltoReady = (): boolean => useSyncExternalStore(subscribe, () => ready);

/**
 * Its eyes, at the place an app's own had. A press opens it, another closes it. On a touch screen Alto has them in its header. Where it
 * doesn't work in this file, a press opens the assistant they picked, or with nobody signed in the way to sign in. None where nothing opens, as in Alto Mini.
 */
export function AltoEyes() {
  const works = useAltoReady();
  if (!useSyncExternalStore(subscribe, () => opens)) return null;
  const label = works ? "Ask Alto" : "Open the assistant";
  return (
    <Tip label={label} shortcut="mod+." side="left">
      <AgentDots pill className="alto-eyes" label={label} onClick={() => open({ toggle: true })} />
    </Tip>
  );
}

/** What this browser has of an app's own chat about `file`, in an app that has none any more. It only reads. */
class Chats extends Assistant {
  protected job(): never {
    throw new Error("Earlier chats are read only.");
  }
}
const chats = new Map<string, Assistant>();
export function chatsOf(file: string): Assistant {
  let of = chats.get(file);
  if (!of) chats.set(file, (of = new Chats(file)));
  return of;
}

const textOf = (turns: readonly Turn[]) => turns.map((turn) => [`You: ${turn.words}`, ...(turn.files ?? []).map((f) => `[Attached: ${f.name}]`), wordsOf(turn.parts)].filter(Boolean).join("\n\n")).join("\n\n");
/** What was said with the app's own assistant, and written to it and not sent, to keep: a button while this browser still has any. Nothing opens those chats any more, and a browser keeps them 30 days at most: this can go Feb 1, 2027. */
export function EarlierChats({ assistant, app }: { assistant: Assistant; /** The app's name. */ app: string }) {
  const turns = useAssistant(assistant, (a) => a.turns);
  const past = useAssistant(assistant, (a) => a.past);
  const words = useAssistant(assistant, (a) => a.words.trim());
  const all = [words && `Not sent: ${words}`, ...[turns, ...past.map((talk) => talk.turns)].map(textOf)].filter(Boolean);
  if (!all.length) return null;
  const save = () => download(all.join("\n\n----\n\n"), `Earlier chats with ${app}.txt`);
  return (
    <div className="pill">
      <IconButton icon={Download01Icon} label="Download earlier chats" onClick={save} />
    </div>
  );
}
