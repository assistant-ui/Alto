// Alto's assistant opens beside the page (alto.experimental.assistant): the app has no chat of its own.
import { alto } from "@alto-os/sdk";
import { BubbleChatDownload01Icon } from "@hugeicons/core-free-icons";
import { useSyncExternalStore, type ReactNode } from "react";
import { useAppName } from "../files/app-name";
import { AgentDots, Item, Tip } from "../kit";
import { ownKept, type Own } from "../storage/own-kept";
import { download } from "../storage/unsaved";
import "./alto-eyes.css";

let [ready, opens] = [false, false];
const { onReady, open } = alto.experimental.assistant;
const subscribe = (changed: () => void) => onReady((now, panel) => (([ready, opens] = [now, panel]), changed()));
/** Whether Alto's assistant works in this file, with what the page offers it (alto.experimental.assistant.offer). */
export const useAltoReady = (): boolean => useSyncExternalStore(subscribe, () => ready);

/**
 * A press opens it, another closes it. On a touch screen Alto has them in its header. Where it doesn't work in this file, a press opens
 * the assistant they picked, or with nobody signed in the way to sign in. None where nothing opens, as in Alto Mini.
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

// What was said with the app's own chat, from before it went. Nothing opens those any more, and a browser keeps them 30 days at most:
// all from here on can go Feb 1, 2027.

/** As those chats were kept, under "chat." and the file, and the ones before it as a list under "chats.". */
type Turn = { words?: string; files?: { name: string }[]; parts?: { text?: string }[] };
type Talk = { turns?: Turn[]; words?: string };
let own: Own | undefined;
let told = 0;
const readers = new Set<() => void>();
const tell = () => (told++, readers.forEach((read) => read()));
const follow = (read: () => void) => (readers.add(read), () => void readers.delete(read));

const textOf = ({ words, turns = [] }: Talk) =>
  [
    words?.trim() && `Not sent: ${words.trim()}`,
    turns.flatMap(({ words, files = [], parts = [] }) => [`You: ${words ?? ""}`, ...files.map((f) => `[Attached: ${f.name}]`), ...parts.flatMap(({ text }) => text?.trim() || [])]).join("\n\n"),
  ].filter(Boolean);
/** What was said there, and written and not sent, to keep: a row for the menu under the file's name, while this browser still has any. */
export function useEarlierChats(file: string | undefined): ReactNode {
  const app = useAppName();
  // Whose they are is known a moment later, and may change.
  own ??= ownKept({ left: tell, known: tell });
  useSyncExternalStore(follow, () => told);
  const all = [...own.every<Talk>(`chat.${file}`), ...own.every<Talk[]>(`chats.${file}`).flat()].flatMap(textOf);
  if (!file || !all.length) return null;
  return (
    <Item icon={BubbleChatDownload01Icon} onSelect={() => download(all.join("\n\n----\n\n"), `Earlier chats with ${app}.txt`)}>
      Download earlier chats
    </Item>
  );
}
