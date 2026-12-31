// Alto's own assistant, in the corner of an app that has none of its own any more: its eyes, which open it beside the page,
// where Alto says that it works in this file (useAltoReady). Elsewhere, as in Alto Mini, for a person who picked another assistant, or
// while they can't have it work in files, the app shows its own as before (alto-ui/ask-alto).
import { alto } from "@alto-os/sdk";
import { Download01Icon } from "@hugeicons/core-free-icons";
import { useSyncExternalStore } from "react";
import { AgentDots, IconButton, Tip } from "../kit";
import { download } from "../storage/unsaved";
import { useAssistant, wordsOf, type Assistant, type Turn } from "./assistant";
import "./alto-eyes.css";

let ready = false;
const { onReady, open } = alto.experimental.assistant;
const subscribe = (changed: () => void) => onReady((now) => ((ready = now), changed()));
/** Whether Alto's assistant works in this file, with what the page offers it (alto.experimental.assistant.offer). */
export const useAltoReady = (): boolean => useSyncExternalStore(subscribe, () => ready);

/** Its eyes, at the place an app's own had. A press opens it, another closes it. On a touch screen Alto has them in its header. */
export const AltoEyes = () => (
  <Tip label="Ask Alto" shortcut="mod+." side="left">
    <AgentDots pill className="alto-eyes" label="Ask Alto" onClick={() => open({ toggle: true })} />
  </Tip>
);

const textOf = (turns: readonly Turn[]) => turns.map((turn) => [`You: ${turn.words}`, ...(turn.files ?? []).map((f) => `[Attached: ${f.name}]`), wordsOf(turn.parts)].filter(Boolean).join("\n\n")).join("\n\n");
/** What was said with the app's own assistant, and written to it and not sent, to keep: a button while this browser still has any. Nothing opens those chats any more. */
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
